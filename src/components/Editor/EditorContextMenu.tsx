import { useEffect, useRef } from 'react';
import { Copy, Sparkles } from 'lucide-react';
import type { EditorContextMenuItem } from '../../plugins/types';

interface EditorContextMenuProps {
  x: number;
  y: number;
  selectedText: string;
  pluginItems: EditorContextMenuItem[];
  onClose: () => void;
}

export function EditorContextMenu({
  x,
  y,
  selectedText,
  pluginItems,
  onClose,
}: EditorContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose]);

  // Clamp coordinates so menu never clips off the bottom/right viewport edge
  const left = Math.min(x, window.innerWidth - 210);
  const top = Math.min(y, window.innerHeight - 160);

  return (
    <div
      ref={menuRef}
      role="menu"
      style={{ left: `${Math.max(8, left)}px`, top: `${Math.max(8, top)}px` }}
      className="fixed z-50 min-w-[184px] rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] p-1 shadow-lg select-none"
    >
      {selectedText && (
        <button
          type="button"
          role="menuitem"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(selectedText);
            } catch {
              // ignore
            }
            onClose();
          }}
          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-left text-[12.5px] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
        >
          <Copy className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
          <span>复制选中文本</span>
        </button>
      )}

      {pluginItems.length > 0 && selectedText && (
        <div className="my-1 border-t border-[var(--border-hairline)]" />
      )}

      {pluginItems.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            item.onSelect(selectedText);
          }}
          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-left text-[12.5px] text-[var(--accent)] hover:bg-[var(--accent-soft)] font-medium transition-colors"
        >
          <Sparkles className="w-3.5 h-3.5 shrink-0" />
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
}
