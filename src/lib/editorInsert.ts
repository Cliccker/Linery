import { Slice, type Node as PMNode, type ResolvedPos } from '@milkdown/kit/prose/model';
import { TextSelection, type EditorState, type Transaction } from '@milkdown/kit/prose/state';

export interface WysiwygInsertResult {
  tr: Transaction;
  insertedFrom: number;
  insertedTo: number;
}

export interface InsertedTextSpan {
  from: number;
  to: number;
  text: string;
}

function isAtEndOfTopLevelBlockquote($from: ResolvedPos): boolean {
  if ($from.depth < 2) return false;
  if ($from.node(1).type.name !== 'blockquote') return false;
  if (!$from.parent.isTextblock) return false;
  if ($from.parentOffset !== $from.parent.content.size) return false;
  for (let d = 1; d < $from.depth; d += 1) {
    if ($from.index(d) !== $from.node(d).childCount - 1) {
      return false;
    }
  }
  return true;
}

/**
 * Builds a ProseMirror transaction that inserts parsed block Markdown cleanly:
 * - Appends at document end when no active user cursor exists.
 * - Inserts top-level sibling blocks after a top-level textblock or top-level
 *   blockquote when the cursor is at its trailing edge (preventing recursive
 *   blockquote nesting or trapping subsequent paragraphs inside a blockquote).
 * - Returns the exact `[insertedFrom, insertedTo]` document range of the newly
 *   inserted content so reveal animations never hide pre-existing text.
 */
export function buildWysiwygInsertTransaction(
  state: EditorState,
  parsed: PMNode,
  useCursor: boolean
): WysiwygInsertResult {
  const { doc, selection } = state;
  let tr = state.tr;
  let insertedFrom = 0;
  let insertedTo = 0;

  if (!useCursor) {
    const lastChild = doc.lastChild;
    const isTrailingEmptyPara =
      lastChild !== null &&
      lastChild.type.name === 'paragraph' &&
      lastChild.content.size === 0;
    if (isTrailingEmptyPara) {
      insertedFrom = doc.content.size - lastChild.nodeSize;
      tr = tr.replaceWith(insertedFrom, doc.content.size, parsed.content);
    } else {
      insertedFrom = doc.content.size;
      tr = tr.insert(insertedFrom, parsed.content);
    }
    insertedTo = tr.doc.content.size;
    tr = tr.setSelection(TextSelection.near(tr.doc.resolve(tr.doc.content.size), -1));
    return { tr, insertedFrom, insertedTo };
  }

  const { $from, empty } = selection;
  const isEmptyPara =
    empty &&
    $from.parent.type.name === 'paragraph' &&
    $from.parent.content.size === 0 &&
    $from.depth > 0;
  const atEndOfBlockquote = empty && isAtEndOfTopLevelBlockquote($from);

  if (
    isEmptyPara &&
    $from.depth === 2 &&
    $from.node(1).type.name === 'blockquote' &&
    $from.node(1).childCount === 1
  ) {
    // Replace a lone empty blockquote cleanly at top level without nesting
    insertedFrom = $from.before(1);
    tr = tr.replaceWith(insertedFrom, $from.after(1), parsed.content);
    insertedTo = Math.min(tr.doc.content.size, insertedFrom + parsed.content.size);
    tr = tr.setSelection(TextSelection.near(tr.doc.resolve(insertedTo), -1));
  } else if (isEmptyPara && atEndOfBlockquote) {
    // Drop trailing empty paragraph inside blockquote and insert sibling after blockquote
    const afterQuote = $from.after(1);
    tr = tr.delete($from.before(), $from.after());
    insertedFrom = tr.mapping.map(afterQuote);
    tr = tr.insert(insertedFrom, parsed.content);
    insertedTo = Math.min(tr.doc.content.size, insertedFrom + parsed.content.size);
    tr = tr.setSelection(TextSelection.near(tr.doc.resolve(insertedTo), -1));
  } else if (isEmptyPara) {
    insertedFrom = $from.before();
    tr = tr.replaceWith(insertedFrom, $from.after(), parsed.content);
    insertedTo = Math.min(tr.doc.content.size, insertedFrom + parsed.content.size);
    tr = tr.setSelection(TextSelection.near(tr.doc.resolve(insertedTo), -1));
  } else if (
    empty &&
    $from.parent.isTextblock &&
    $from.parentOffset === $from.parent.content.size &&
    ($from.depth === 1 || atEndOfBlockquote)
  ) {
    insertedFrom = $from.after(1);
    tr = tr.insert(insertedFrom, parsed.content);
    insertedTo = Math.min(tr.doc.content.size, insertedFrom + parsed.content.size);
    tr = tr.setSelection(TextSelection.near(tr.doc.resolve(insertedTo), -1));
  } else {
    const stepStartIdx = tr.steps.length;
    tr = tr.replaceSelection(new Slice(parsed.content, 0, 0));

    let minNew = tr.doc.content.size;
    let maxNew = 0;
    for (let i = stepStartIdx; i < tr.steps.length; i += 1) {
      const map = tr.mapping.maps[i];
      const remaining = tr.mapping.slice(i + 1);
      map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
        const mappedStart = remaining.map(newStart, -1);
        const mappedEnd = remaining.map(newEnd, 1);
        if (mappedStart < minNew) minNew = mappedStart;
        if (mappedEnd > maxNew) maxNew = mappedEnd;
      });
    }

    if (minNew <= maxNew) {
      insertedFrom = minNew;
      insertedTo = maxNew;
    } else {
      insertedFrom = tr.selection.from;
      insertedTo = tr.selection.to;
    }
  }

  return { tr, insertedFrom, insertedTo };
}

/**
 * Extracts exact text node position spans strictly within `[insertedFrom, insertedTo]`
 * so typewriter reveal targets only newly inserted text and never touches existing text.
 */
export function collectInsertedTextSpans(
  doc: PMNode,
  insertedFrom: number,
  insertedTo: number
): InsertedTextSpan[] {
  const clampedStart = Math.max(0, Math.min(insertedFrom, doc.content.size));
  const clampedEnd = Math.max(clampedStart, Math.min(insertedTo, doc.content.size));
  if (clampedStart >= clampedEnd) return [];

  const spans: InsertedTextSpan[] = [];
  doc.nodesBetween(clampedStart, clampedEnd, (node, pos) => {
    if (!node.isText || !node.text) return true;
    const from = Math.max(pos, clampedStart);
    const to = Math.min(pos + node.nodeSize, clampedEnd);
    if (from < to) {
      spans.push({
        from,
        to,
        text: node.text.slice(from - pos, to - pos),
      });
    }
    return false;
  });
  return spans;
}

export interface SourceInsertPlan {
  from: number;
  to: number;
  insert: string;
  contentStart: number;
  contentEnd: number;
  anchor: number;
}

/**
 * Computes normalized Markdown block insertion for SourceEditor (CodeMirror 6):
 * - Avoids leading blank lines on empty documents.
 * - Guarantees CommonMark paragraph/blockquote separation (`\n\n`) from adjacent blocks.
 * - Prevents triple-newline (`\n\n\n`) accumulation across consecutive sends.
 */
export function computeSourceMarkdownInsert(
  doc: string,
  selection: { from: number; to: number },
  md: string,
  useCursor: boolean
): SourceInsertPlan | null {
  const cleaned = md.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return null;

  const docLen = doc.length;

  if (!useCursor) {
    if (doc.trim().length === 0) {
      const insert = `${cleaned}\n`;
      return {
        from: 0,
        to: docLen,
        insert,
        contentStart: 0,
        contentEnd: cleaned.length,
        anchor: insert.length,
      };
    }
    const trailingNlMatch = doc.match(/\n+$/);
    const trailingNl = trailingNlMatch ? trailingNlMatch[0].length : 0;
    const prefix = trailingNl >= 2 ? '' : trailingNl === 1 ? '\n' : '\n\n';
    const insert = `${prefix}${cleaned}\n`;
    const contentStart = docLen + prefix.length;
    const contentEnd = contentStart + cleaned.length;
    return {
      from: docLen,
      to: docLen,
      insert,
      contentStart,
      contentEnd,
      anchor: docLen + insert.length,
    };
  }

  const from = Math.max(0, Math.min(selection.from, docLen));
  const to = Math.max(from, Math.min(selection.to, docLen));
  const before = doc.slice(0, from);
  const after = doc.slice(to);

  if (before.trim().length === 0 && after.trim().length === 0) {
    const insert = `${cleaned}\n`;
    return {
      from: 0,
      to: docLen,
      insert,
      contentStart: 0,
      contentEnd: cleaned.length,
      anchor: insert.length,
    };
  }

  let prefix = '';
  if (before.trim().length > 0) {
    const trailingNlMatch = before.match(/\n+$/);
    const trailingNl = trailingNlMatch ? trailingNlMatch[0].length : 0;
    prefix = trailingNl >= 2 ? '' : trailingNl === 1 ? '\n' : '\n\n';
  }

  let suffix = '';
  let anchorAtEndOfInsert = false;
  if (after.trim().length === 0) {
    if (after.length === 0) {
      suffix = '\n';
      anchorAtEndOfInsert = true;
    } else {
      suffix = '';
    }
  } else {
    const leadingNlMatch = after.match(/^\n+/);
    const leadingNl = leadingNlMatch ? leadingNlMatch[0].length : 0;
    suffix = leadingNl >= 2 ? '' : leadingNl === 1 ? '\n' : '\n\n';
  }

  const insert = `${prefix}${cleaned}${suffix}`;
  const contentStart = from + prefix.length;
  const contentEnd = contentStart + cleaned.length;
  const anchor = anchorAtEndOfInsert ? from + insert.length : contentEnd;

  return {
    from,
    to,
    insert,
    contentStart,
    contentEnd,
    anchor,
  };
}
