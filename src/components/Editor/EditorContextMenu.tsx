import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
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
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onClose]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const first = menuRef.current?.querySelector<HTMLButtonElement>(
        'button[role="menuitem"]:not([disabled])'
      );
      first?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const handleMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const menu = menuRef.current;
    if (!menu) return;
    const items = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not([disabled])')
    );
    if (items.length === 0) return;
    const currentIdx = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[(currentIdx + 1) % items.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[(currentIdx <= 0 ? items.length - 1 : currentIdx - 1)]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1]?.focus();
    } else if (e.key === 'Tab') {
      onClose();
    }
  };

  // Clamp coordinates so menu never clips off the bottom/right viewport edge
  const left = Math.min(x, window.innerWidth - 210);
  const top = Math.min(y, window.innerHeight - 160);

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="编辑器快捷操作"
      tabIndex={-1}
      onKeyDown={handleMenuKeyDown}
      style={{ left: `${Math.max(8, left)}px`, top: `${Math.max(8, top)}px` }}
      className="ln-menu fixed z-50 min-w-[188px] p-1 select-none"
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
          className="ln-menu-item justify-start"
        >
          <Copy className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
          <span>复制选中文本</span>
        </button>
      )}

      {pluginItems.length > 0 && selectedText && (
        <div className="my-1 border-t border-[var(--border-hairline)]" role="separator" />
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
          className="ln-menu-item ln-menu-item-accent justify-start"
        >
          <Sparkles className="w-3.5 h-3.5 shrink-0" />
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
}
