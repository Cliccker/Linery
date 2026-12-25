import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { FileText, Search } from 'lucide-react';
import { useAppStore } from '../stores/useAppStore';
import { flattenFiles } from '../lib/markdown';

interface QuickSwitcherProps {
  onSelectFile: (path: string) => void;
}

export function QuickSwitcher({ onSelectFile }: QuickSwitcherProps) {
  const open = useAppStore((s) => s.quickSwitcherOpen);
  const setOpen = useAppStore((s) => s.setQuickSwitcherOpen);
  const workspace = useAppStore((s) => s.workspace);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listboxId = useId();
  const optionIdPrefix = useId();
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);

  const files = useMemo(
    () => (workspace ? flattenFiles(workspace.tree) : []),
    [workspace]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return files.slice(0, 30);
    return files
      .filter(
        (f) =>
          f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [files, query]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setQuery('');
      setActiveIdx(0);
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    itemRefs.current[activeIdx]?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIdx, filtered.length]);

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="quick-switcher-title"
      onClose={() => setOpen(false)}
      className="ln-dialog"
    >
      <h1 id="quick-switcher-title" className="sr-only">
        切换文档
      </h1>
      <div className="p-2 border-b border-[var(--border-hairline)]">
        <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] transition-colors focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--focus-ring-color)]">
          <Search className="w-4 h-4 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
          <input
            autoFocus
            type="search"
            role="combobox"
            aria-label="搜索工作区中的文档"
            aria-expanded={true}
            aria-autocomplete="list"
            aria-controls={listboxId}
            aria-activedescendant={
              filtered[activeIdx] ? `${optionIdPrefix}-${activeIdx}` : undefined
            }
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIdx((i) => Math.min(i + 1, Math.max(0, filtered.length - 1)));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && filtered[activeIdx]) {
                e.preventDefault();
                onSelectFile(filtered[activeIdx].path);
                setOpen(false);
              }
            }}
            placeholder="搜索工作区中的文档…"
            className="flex-1 bg-transparent text-[13.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none"
          />
        </div>
      </div>

      <div
        id={listboxId}
        role="listbox"
        aria-label="工作区文档列表"
        className="ln-scroll max-h-[340px] overflow-y-auto p-1.5"
      >
        {filtered.length > 0 ? (
          filtered.map((f, idx) => (
            <button
              key={f.path}
              ref={(el) => {
                itemRefs.current[idx] = el;
              }}
              id={`${optionIdPrefix}-${idx}`}
              type="button"
              role="option"
              aria-selected={idx === activeIdx}
              onClick={() => {
                onSelectFile(f.path);
                setOpen(false);
              }}
              className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-[var(--radius-md)] text-left text-[13px] transition-colors ${
                idx === activeIdx
                  ? 'bg-[var(--accent-soft)] text-[var(--ink-primary)]'
                  : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <FileText className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />
              <span className="font-medium truncate">{f.name}</span>
              <span className="ml-auto text-[11px] text-[var(--ink-secondary)] truncate max-w-[240px]">
                {workspace
                  ? f.path.replace(workspace.rootPath, '').replace(/^[/\\]/, '')
                  : f.path}
              </span>
            </button>
          ))
        ) : (
          <p className="py-8 text-center text-[12.5px] text-[var(--ink-secondary)]">
            {workspace ? '未找到匹配文档' : '请先打开工作区'}
          </p>
        )}
      </div>
    </dialog>
  );
}
