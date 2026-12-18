import { useEffect, useMemo, useRef, useState } from 'react';
import { Hash, X } from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';

interface FlomoNoteEditorProps {
  value: string;
  onChange: (next: string) => void;
  onSubmit: () => void;
  onCancel?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  minRows?: number;
  disabled?: boolean;
}

const TAG_TOKEN_RE = /(#[^\s#，。；;：:,()（）[\]【】]+)/g;

export function extractInlineTags(text: string): string[] {
  const withoutUrls = text.replace(/https?:\/\/\S+/g, ' ');
  const re = /(?:^|[\s\p{P}])#([^\s#，。；;：:,()（）[\]【】]+)/gu;
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(withoutUrls)) !== null) {
    const clean = m[1].trim();
    if (clean && !out.includes(clean)) out.push(clean);
  }
  return out;
}

function renderHighlightedSegments(text: string) {
  if (!text) return null;
  const parts = text.split(TAG_TOKEN_RE);
  return parts.map((part, idx) => {
    if (part.startsWith('#') && part.length > 1) {
      return (
        <mark
          key={idx}
          className="bg-[var(--accent-soft)] text-[var(--accent)] rounded px-0.5 py-0 font-normal"
        >
          {part}
        </mark>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

/**
 * Restrained card note editor with live inline `#tag` highlighting,
 * `#` autocomplete against local flomo tags, and live tag pill preview.
 */
export function FlomoNoteEditor({
  value,
  onChange,
  onSubmit,
  onCancel,
  placeholder = '写下此刻的想法，输入 # 添加标签（如 #灵感/写作）…',
  autoFocus = true,
  minRows = 4,
  disabled = false,
}: FlomoNoteEditorProps) {
  const allTags = useAppStore((s) => s.flomoTags);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);

  const [caretPos, setCaretPos] = useState(value.length);
  const [suggestIdx, setSuggestIdx] = useState(0);

  const parsedTags = useMemo(() => extractInlineTags(value), [value]);

  // Detect active `#prefix` token right before the cursor for tag autocomplete
  const activeHashMatch = useMemo(() => {
    const before = value.slice(0, caretPos);
    const m = before.match(/(?:^|\s)#([^\s#]*)$/);
    if (!m) return null;
    return {
      query: m[1].toLowerCase(),
      start: before.length - m[1].length - 1, // index of '#'
      end: caretPos,
    };
  }, [value, caretPos]);

  const suggestions = useMemo(() => {
    if (!activeHashMatch) return [];
    const q = activeHashMatch.query;
    return allTags
      .filter((t) => !q || t.tag.toLowerCase().includes(q))
      .slice(0, 6);
  }, [activeHashMatch, allTags]);

  useEffect(() => {
    setSuggestIdx(0);
  }, [activeHashMatch?.query]);

  useEffect(() => {
    if (autoFocus && textareaRef.current) {
      const el = textareaRef.current;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      setCaretPos(el.value.length);
    }
  }, [autoFocus]);

  const syncScroll = () => {
    if (textareaRef.current && backdropRef.current) {
      backdropRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  const applySuggestion = (tag: string) => {
    if (!activeHashMatch) return;
    const before = value.slice(0, activeHashMatch.start);
    const after = value.slice(activeHashMatch.end);
    const inserted = `#${tag} `;
    const next = `${before}${inserted}${after}`;
    onChange(next);
    const nextPos = before.length + inserted.length;
    setCaretPos(nextPos);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(nextPos, nextPos);
      }
    });
  };

  const appendQuickTag = (tag: string) => {
    if (parsedTags.includes(tag)) return;
    const sep = value.trim().length === 0 || /\s$/.test(value) ? '' : ' ';
    const next = `${value}${sep}#${tag} `;
    onChange(next);
    setCaretPos(next.length);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(next.length, next.length);
      }
    });
  };

  const removeTag = (tag: string) => {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`#${escaped}(?=[\\s\\p{P}]|$)[ \\t]*`, 'gu');
    const next = value.replace(re, '').replace(/\n{3,}/g, '\n\n').trimEnd();
    onChange(next);
  };

  const minHeightPx = Math.max(88, minRows * 22 + 20);

  return (
    <div className="flex flex-col gap-2">
      <div className="relative rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-strong)] focus-within:border-[var(--accent)] transition-colors">
        {/* Highlight backdrop layer */}
        <div
          ref={backdropRef}
          aria-hidden="true"
          style={{ minHeight: `${minHeightPx}px`, maxHeight: '240px' }}
          className="pointer-events-none absolute inset-0 overflow-hidden px-3 py-2.5 text-[13px] leading-[1.7] whitespace-pre-wrap break-words font-sans text-[var(--ink-primary)]"
        >
          {value ? (
            <>
              {renderHighlightedSegments(value)}
              {value.endsWith('\n') ? '\n ' : ''}
            </>
          ) : (
            <span className="text-[var(--ink-muted)]">{placeholder}</span>
          )}
        </div>

        {/* Transparent interactive textarea aligned pixel-for-pixel */}
        <textarea
          ref={textareaRef}
          value={value}
          disabled={disabled}
          rows={minRows}
          style={{ minHeight: `${minHeightPx}px`, maxHeight: '240px' }}
          onScroll={syncScroll}
          onChange={(e) => {
            onChange(e.target.value);
            setCaretPos(e.target.selectionStart ?? e.target.value.length);
          }}
          onSelect={(e) => {
            setCaretPos(e.currentTarget.selectionStart ?? value.length);
          }}
          onKeyUp={(e) => {
            setCaretPos(e.currentTarget.selectionStart ?? value.length);
          }}
          onKeyDown={(e) => {
            if (suggestions.length > 0 && activeHashMatch) {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSuggestIdx((i) => (i + 1) % suggestions.length);
                return;
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSuggestIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
                return;
              }
              if (e.key === 'Tab' || (e.key === 'Enter' && !e.ctrlKey && !e.metaKey)) {
                e.preventDefault();
                applySuggestion(suggestions[suggestIdx].tag);
                return;
              }
            }
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              onSubmit();
            } else if (e.key === 'Escape' && onCancel) {
              e.preventDefault();
              onCancel();
            }
          }}
          className="ln-scroll relative z-10 w-full resize-y bg-transparent px-3 py-2.5 text-[13px] leading-[1.7] whitespace-pre-wrap break-words font-sans text-transparent caret-[var(--accent)] outline-none selection:bg-[var(--accent-soft)]"
        />

        {/* `#` tag autocomplete popover */}
        {suggestions.length > 0 && activeHashMatch && (
          <div className="absolute left-2 bottom-full mb-1 z-30 min-w-[180px] max-w-[260px] rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] shadow-md p-1">
            <div className="px-2 py-0.5 text-[10.5px] text-[var(--ink-muted)]">
              选择已有标签 (Tab / Enter)
            </div>
            {suggestions.map((item, idx) => (
              <button
                key={item.tag}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applySuggestion(item.tag);
                }}
                className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded text-left text-[12px] ${
                  idx === suggestIdx
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <span className="truncate">#{item.tag}</span>
                <span className="text-[10.5px] text-[var(--ink-muted)] tabular-nums">
                  {item.count}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Live auto-rendered tag pills bar */}
      <div className="flex flex-wrap items-center gap-1.5 min-h-[22px]">
        {parsedTags.map((tg) => (
          <span
            key={tg}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-[var(--accent-soft)] text-[var(--accent)]"
          >
            <Hash className="w-2.5 h-2.5" />
            <span>{tg}</span>
            <button
              type="button"
              onClick={() => removeTag(tg)}
              title={`移除 #${tg}`}
              className="hover:opacity-75"
            >
              <X className="w-2.5 h-2.5" />
            </button>
          </span>
        ))}
        {allTags
          .filter((t) => !parsedTags.includes(t.tag))
          .slice(0, 4)
          .map((t) => (
            <button
              key={t.tag}
              type="button"
              onClick={() => appendQuickTag(t.tag)}
              title={`快速添加 #${t.tag}`}
              className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] border border-dashed border-[var(--border-strong)] text-[var(--ink-muted)] hover:text-[var(--accent)] hover:border-[var(--accent)] transition-colors"
            >
              <span>+ #{t.tag}</span>
            </button>
          ))}
      </div>
    </div>
  );
}
