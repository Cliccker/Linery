import type { ReactNode } from 'react';
import { openUrl } from '@tauri-apps/plugin-opener';

interface ReleaseNotesMarkdownProps {
  markdown: string;
}

const INLINE_TOKEN_PATTERN =
  '(`[^`\\n]+`|\\*\\*[^*\\n]+?\\*\\*|~~[^~\\n]+?~~|\\*[^*\\n]+?\\*|\\[[^\\]]+\\]\\((https?:\\/\\/[^\\s)]+)\\))';
const MAX_INLINE_DEPTH = 6;

function renderInline(text: string, keyPrefix: string, depth = 0): ReactNode[] {
  if (depth >= MAX_INLINE_DEPTH) {
    return [text];
  }

  const nodes: ReactNode[] = [];
  const tokenRe = new RegExp(INLINE_TOKEN_PATTERN, 'g');
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    if (token.length === 0) {
      tokenRe.lastIndex += 1;
      continue;
    }

    const key = `${keyPrefix}-${idx++}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key}
          className="px-1.5 py-[1px] mx-[1px] rounded-[var(--radius-xs)] bg-[var(--bg-subtle)] border border-[var(--border-hairline)] font-mono text-[11.5px] text-[var(--ink-primary)]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key} className="font-semibold text-[var(--ink-primary)]">
          {renderInline(token.slice(2, -2), `${key}-b`, depth + 1)}
        </strong>
      );
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      nodes.push(
        <del key={key} className="text-[var(--ink-muted)]">
          {renderInline(token.slice(2, -2), `${key}-d`, depth + 1)}
        </del>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key} className="italic">
          {renderInline(token.slice(1, -1), `${key}-i`, depth + 1)}
        </em>
      );
    } else if (token.startsWith('[') && match[2]) {
      const labelEnd = token.indexOf('](');
      const label = labelEnd > 1 ? token.slice(1, labelEnd) : match[2];
      const href = match[2];
      nodes.push(
        <a
          key={key}
          href={href}
          onClick={(e) => {
            e.preventDefault();
            openUrl(href).catch(() => {});
          }}
          className="text-[var(--accent)] underline decoration-[var(--accent)]/40 underline-offset-2 hover:decoration-[var(--accent)] transition-colors cursor-pointer"
        >
          {label}
        </a>
      );
    } else {
      nodes.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

export function ReleaseNotesMarkdown({ markdown }: ReleaseNotesMarkdownProps) {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(
        <pre
          key={`b-${blockKey++}`}
          className="rounded-[var(--radius-md)] bg-[var(--bg-subtle)] border border-[var(--border-hairline)] px-3 py-2 overflow-x-auto font-mono text-[11.5px] text-[var(--ink-primary)] leading-relaxed"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>
      );
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(
        <hr
          key={`b-${blockKey++}`}
          className="border-0 border-t border-[var(--border-hairline)] my-1.5"
        />
      );
      i += 1;
      continue;
    }

    // Heading (# to ####)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = headingMatch[2];
      const key = `b-${blockKey++}`;
      blocks.push(
        <div
          key={key}
          className={`flex items-center gap-2 font-semibold text-[var(--ink-primary)] mt-2 first:mt-0 ${
            level <= 2 ? 'text-[13.5px]' : 'text-[12.5px]'
          }`}
        >
          <span
            className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]/80 shrink-0"
            aria-hidden="true"
          />
          <span>{renderInline(content, key)}</span>
        </div>
      );
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const key = `b-${blockKey++}`;
      blocks.push(
        <blockquote
          key={key}
          className="border-l-2 border-[var(--accent)]/45 pl-3 py-0.5 text-[12px] text-[var(--ink-secondary)] leading-relaxed"
        >
          {renderInline(quoteLines.join(' '), key)}
        </blockquote>
      );
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
        i += 1;
      }
      const key = `b-${blockKey++}`;
      blocks.push(
        <ul key={key} className="space-y-1.5 pl-3.5 leading-[1.68]">
          {items.map((item, idx) => (
            <li
              key={`${key}-${idx}`}
              className="relative pl-2.5 before:content-[''] before:absolute before:left-0 before:top-[0.68em] before:w-1 before:h-1 before:rounded-full before:bg-[var(--ink-muted)]/70"
            >
              {renderInline(item, `${key}-${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      const key = `b-${blockKey++}`;
      blocks.push(
        <ol key={key} className="list-decimal pl-5 space-y-1.5 leading-[1.68]">
          {items.map((item, idx) => (
            <li key={`${key}-${idx}`} className="marker:text-[var(--ink-muted)] marker:text-[11.5px]">
              {renderInline(item, `${key}-${idx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph (merge consecutive plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,4}\s+|[-*+]\s+|\d+\.\s+|>\s?|```|(-{3,}|\*{3,}|_{3,})$)/.test(
        lines[i].trim()
      )
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    if (paraLines.length === 0) {
      paraLines.push(trimmed);
      i += 1;
    }
    const key = `b-${blockKey++}`;
    blocks.push(
      <p key={key} className="leading-[1.68] text-[var(--ink-secondary)] text-[12px]">
        {renderInline(paraLines.join(' '), key)}
      </p>
    );
  }

  return <div className="flex flex-col gap-2.5">{blocks}</div>;
}
