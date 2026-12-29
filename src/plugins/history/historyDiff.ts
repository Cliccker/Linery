export interface DiffSpan {
  kind: 'equal' | 'insert' | 'delete';
  text: string;
}

export type DiffBlock =
  | {
      kind: 'equal';
      lines: string[];
      startOldLine: number;
      startNewLine: number;
    }
  | {
      kind: 'change';
      spans: DiffSpan[];
      oldLineCount: number;
      newLineCount: number;
    };

export interface ManuscriptDiffResult {
  identical: boolean;
  blocks: DiffBlock[];
  addedCount: number;
  removedCount: number;
}

export type DisplayDiffItem =
  | {
      kind: 'equal';
      text: string;
      key: string;
    }
  | {
      kind: 'change';
      spans: DiffSpan[];
      key: string;
    }
  | {
      kind: 'collapsed';
      hiddenLineCount: number;
      key: string;
    };

type EditOp =
  | { kind: 'equal'; value: string }
  | { kind: 'insert'; value: string }
  | { kind: 'delete'; value: string };

const MAX_LINE_DIFF_LIMIT = 2000;
const MAX_LINE_MYERS_D = 800;
const MAX_INLINE_TOKENS = 3600;
const MAX_INLINE_MYERS_D = 600;

/**
 * Splits prose into Chinese-friendly tokens:
 * each CJK character or fullwidth punctuation is 1 token,
 * contiguous ASCII words/numbers stay intact, and whitespace runs group together.
 */
export function tokenizeForInlineDiff(text: string): string[] {
  if (!text) return [];
  const matches = text.match(
    /[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF\u3000-\u303F\uFF00-\uFFEF]|[A-Za-z0-9_]+|\s+|./gu
  );
  return matches ?? [];
}

/**
 * Myers O((N+M)D) sequence diff with common prefix/suffix trimming and bounded fallback.
 * Returns null if the edit distance exceeds `maxD`.
 */
function myersDiff(a: readonly string[], b: readonly string[], maxD: number): EditOp[] | null {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  if (max === 0) return [];

  const limitD = Math.min(max, maxD);
  const offset = limitD;
  const v = new Int32Array(2 * limitD + 1);
  const trace: Int32Array[] = [];

  for (let d = 0; d <= limitD; d++) {
    const snapshot = new Int32Array(2 * d + 1);
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[k - 1 + offset] < v[k + 1 + offset])) {
        x = v[k + 1 + offset];
      } else {
        x = v[k - 1 + offset] + 1;
      }
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      v[k + offset] = x;
      snapshot[k + d] = x;

      if (x >= n && y >= m) {
        trace.push(snapshot);
        return backtrackMyers(a, b, trace);
      }
    }
    trace.push(snapshot);
  }

  return null;
}

function backtrackMyers(
  a: readonly string[],
  b: readonly string[],
  trace: Int32Array[]
): EditOp[] {
  const ops: EditOp[] = [];
  let x = a.length;
  let y = b.length;

  for (let d = trace.length - 1; d >= 0; d--) {
    const k = x - y;

    let prevK: number;
    if (d === 0) {
      prevK = 0;
    } else if (k === -d || (k !== d && trace[d - 1][k - 1 + (d - 1)] < trace[d - 1][k + 1 + (d - 1)])) {
      prevK = k + 1;
    } else {
      prevK = k - 1;
    }

    const prevX = d === 0 ? 0 : trace[d - 1][prevK + (d - 1)];
    const prevY = prevX - prevK;

    while (x > prevX && y > prevY) {
      ops.push({ kind: 'equal', value: a[x - 1] });
      x -= 1;
      y -= 1;
    }

    if (d > 0) {
      if (x === prevX) {
        ops.push({ kind: 'insert', value: b[y - 1] });
        y -= 1;
      } else {
        ops.push({ kind: 'delete', value: a[x - 1] });
        x -= 1;
      }
    }
  }

  ops.reverse();
  return ops;
}

function diffSequences(a: readonly string[], b: readonly string[], maxD: number): EditOp[] {
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);

  const ops: EditOp[] = [];
  for (let i = 0; i < prefix; i++) {
    ops.push({ kind: 'equal', value: a[i] });
  }

  if (aMid.length === 0) {
    for (const val of bMid) ops.push({ kind: 'insert', value: val });
  } else if (bMid.length === 0) {
    for (const val of aMid) ops.push({ kind: 'delete', value: val });
  } else {
    const midOps = myersDiff(aMid, bMid, maxD);
    if (midOps) {
      ops.push(...midOps);
    } else {
      for (const val of aMid) ops.push({ kind: 'delete', value: val });
      for (const val of bMid) ops.push({ kind: 'insert', value: val });
    }
  }

  for (let i = a.length - suffix; i < a.length; i++) {
    ops.push({ kind: 'equal', value: a[i] });
  }

  return ops;
}

function coalesceSpans(rawSpans: DiffSpan[]): DiffSpan[] {
  const out: DiffSpan[] = [];
  for (const span of rawSpans) {
    if (!span.text) continue;
    const prev = out[out.length - 1];
    if (prev && prev.kind === span.kind) {
      prev.text += span.text;
    } else {
      out.push({ kind: span.kind, text: span.text });
    }
  }
  return out;
}

function computeInlineSpans(oldLines: string[], newLines: string[]): DiffSpan[] {
  const oldText = oldLines.join('\n');
  const newText = newLines.join('\n');

  if (!oldText) {
    return newText ? [{ kind: 'insert', text: newText }] : [];
  }
  if (!newText) {
    return [{ kind: 'delete', text: oldText }];
  }

  const oldTokens = tokenizeForInlineDiff(oldText);
  const newTokens = tokenizeForInlineDiff(newText);

  if (oldTokens.length + newTokens.length > MAX_INLINE_TOKENS) {
    return coalesceSpans([
      { kind: 'delete', text: oldText },
      { kind: 'insert', text: newText },
    ]);
  }

  const ops = diffSequences(oldTokens, newTokens, MAX_INLINE_MYERS_D);
  return coalesceSpans(ops.map((op) => ({ kind: op.kind, text: op.value })));
}

/**
 * Computes a two-level manuscript diff: line-level alignment followed by
 * CJK-aware inline token diffing inside changed blocks.
 */
export function computeManuscriptDiff(oldText: string, newText: string): ManuscriptDiffResult {
  const normOld = oldText.replace(/\r\n/g, '\n');
  const normNew = newText.replace(/\r\n/g, '\n');

  if (normOld === normNew) {
    return {
      identical: true,
      blocks: normOld
        ? [
            {
              kind: 'equal',
              lines: normOld.split('\n'),
              startOldLine: 1,
              startNewLine: 1,
            },
          ]
        : [],
      addedCount: 0,
      removedCount: 0,
    };
  }

  const oldLines = normOld === '' ? [] : normOld.split('\n');
  const newLines = normNew === '' ? [] : normNew.split('\n');

  let ops: EditOp[];
  if (oldLines.length > MAX_LINE_DIFF_LIMIT || newLines.length > MAX_LINE_DIFF_LIMIT) {
    // Fast coarse path for very large documents: trim common prefix/suffix, fallback to block replace
    let prefix = 0;
    while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) {
      prefix += 1;
    }
    let suffix = 0;
    while (
      suffix < oldLines.length - prefix &&
      suffix < newLines.length - prefix &&
      oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
    ) {
      suffix += 1;
    }
    ops = [];
    for (let i = 0; i < prefix; i++) ops.push({ kind: 'equal', value: oldLines[i] });
    for (let i = prefix; i < oldLines.length - suffix; i++) ops.push({ kind: 'delete', value: oldLines[i] });
    for (let i = prefix; i < newLines.length - suffix; i++) ops.push({ kind: 'insert', value: newLines[i] });
    for (let i = oldLines.length - suffix; i < oldLines.length; i++) ops.push({ kind: 'equal', value: oldLines[i] });
  } else {
    ops = diffSequences(oldLines, newLines, MAX_LINE_MYERS_D);
  }

  const blocks: DiffBlock[] = [];
  let addedCount = 0;
  let removedCount = 0;
  let oldLineCursor = 1;
  let newLineCursor = 1;

  let i = 0;
  while (i < ops.length) {
    if (ops[i].kind === 'equal') {
      const startOldLine = oldLineCursor;
      const startNewLine = newLineCursor;
      const lines: string[] = [];
      while (i < ops.length && ops[i].kind === 'equal') {
        lines.push(ops[i].value);
        oldLineCursor += 1;
        newLineCursor += 1;
        i += 1;
      }
      blocks.push({ kind: 'equal', lines, startOldLine, startNewLine });
    } else {
      const deleted: string[] = [];
      const inserted: string[] = [];
      while (i < ops.length && ops[i].kind !== 'equal') {
        if (ops[i].kind === 'delete') {
          deleted.push(ops[i].value);
          oldLineCursor += 1;
        } else {
          inserted.push(ops[i].value);
          newLineCursor += 1;
        }
        i += 1;
      }

      const spans = computeInlineSpans(deleted, inserted);
      for (const span of spans) {
        if (span.kind === 'insert' && span.text.trim().length > 0) addedCount += 1;
        if (span.kind === 'delete' && span.text.trim().length > 0) removedCount += 1;
      }

      blocks.push({
        kind: 'change',
        spans,
        oldLineCount: deleted.length,
        newLineCount: inserted.length,
      });
    }
  }

  return {
    identical: addedCount === 0 && removedCount === 0 && normOld === normNew,
    blocks,
    addedCount,
    removedCount,
  };
}

/**
 * Converts diff blocks into display items, optionally folding long unchanged sections
 * while preserving `contextLines` around each changed block.
 */
export function foldDiffBlocks(
  blocks: DiffBlock[],
  onlyChanges: boolean,
  contextLines = 1
): DisplayDiffItem[] {
  const items: DisplayDiffItem[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.kind === 'change') {
      items.push({
        kind: 'change',
        spans: block.spans,
        key: `chg-${i}`,
      });
      continue;
    }

    if (!onlyChanges) {
      items.push({
        kind: 'equal',
        text: block.lines.join('\n'),
        key: `eq-${i}`,
      });
      continue;
    }

    const hasPrevChange = i > 0 && blocks[i - 1].kind === 'change';
    const hasNextChange = i < blocks.length - 1 && blocks[i + 1].kind === 'change';
    const leading = hasPrevChange ? contextLines : 0;
    const trailing = hasNextChange ? contextLines : 0;

    if (block.lines.length <= leading + trailing + 1) {
      items.push({
        kind: 'equal',
        text: block.lines.join('\n'),
        key: `eq-${i}`,
      });
      continue;
    }

    if (leading > 0) {
      items.push({
        kind: 'equal',
        text: block.lines.slice(0, leading).join('\n'),
        key: `eq-${i}-lead`,
      });
    }

    const hiddenCount = block.lines.length - leading - trailing;
    if (hiddenCount > 0) {
      items.push({
        kind: 'collapsed',
        hiddenLineCount: hiddenCount,
        key: `col-${i}`,
      });
    }

    if (trailing > 0) {
      items.push({
        kind: 'equal',
        text: block.lines.slice(block.lines.length - trailing).join('\n'),
        key: `eq-${i}-trail`,
      });
    }
  }

  return items;
}
