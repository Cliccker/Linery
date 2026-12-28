import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  GripHorizontal,
  Quote,
  RotateCcw,
  SendHorizontal,
  X,
} from 'lucide-react';
import { Button, IconButton } from '../../components/ui';
import type { InsertMarkdownOptions } from '../../components/Editor/types';
import { prefersReducedMotion } from '../../lib/revealAnimation';
import {
  clampBoxRect,
  computeDefaultBoxRect,
  DIALOGUE_MIN_HEIGHT,
  DIALOGUE_MIN_WIDTH,
  formatDialogueForInsert,
  type DialogueBoxRect,
  type ViewportBounds,
} from './dialogueModel';
import { useDialogueStore } from './useDialogueStore';

interface DialogueFloatingBoxProps {
  onInsertMarkdown: (md: string, opts?: InsertMarkdownOptions) => void;
  getEditorDropRect?: () => DOMRect | null;
}

type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

type InteractionState =
  | {
      kind: 'move';
      pointerId: number;
      startClientX: number;
      startClientY: number;
      origin: DialogueBoxRect;
    }
  | {
      kind: 'resize';
      dir: ResizeDirection;
      pointerId: number;
      startClientX: number;
      startClientY: number;
      origin: DialogueBoxRect;
    };

function getViewportBounds(): ViewportBounds {
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    topInset: 46,
    bottomInset: 34,
    sideInset: 12,
  };
}

export function DialogueFloatingBox({
  onInsertMarkdown,
  getEditorDropRect,
}: DialogueFloatingBoxProps) {
  const open = useDialogueStore((s) => s.open);
  const storedRect = useDialogueStore((s) => s.boxRect);
  const prefs = useDialogueStore((s) => s.prefs);

  const closeBox = useDialogueStore((s) => s.closeBox);
  const setBoxRect = useDialogueStore((s) => s.setBoxRect);
  const resetBoxRect = useDialogueStore((s) => s.resetBoxRect);
  const updatePrefs = useDialogueStore((s) => s.updatePrefs);

  const [draft, setDraft] = useState('');
  const [liveRect, setLiveRect] = useState<DialogueBoxRect>(() => {
    const vp = getViewportBounds();
    return storedRect
      ? clampBoxRect(storedRect, vp)
      : computeDefaultBoxRect(vp, getEditorDropRect?.());
  });
  const [isInteracting, setIsInteracting] = useState(false);
  const [sentCount, setSentCount] = useState(0);

  const boxRef = useRef<HTMLElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const interactionRef = useRef<InteractionState | null>(null);
  const liveRectRef = useRef<DialogueBoxRect>(liveRect);
  liveRectRef.current = liveRect;

  // Sync rect when opened or when reset to default
  useEffect(() => {
    if (!open) return;
    const vp = getViewportBounds();
    const next = storedRect
      ? clampBoxRect(storedRect, vp)
      : computeDefaultBoxRect(vp, getEditorDropRect?.());
    setLiveRect(next);
  }, [open, storedRect, getEditorDropRect]);

  // Focus composer when opened
  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      composerRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  // Keep floating box inside viewport when the window resizes
  useEffect(() => {
    if (!open) return;
    const onResize = () => {
      const vp = getViewportBounds();
      setLiveRect((prev) => clampBoxRect(prev, vp));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open]);

  const handleSubmit = useCallback(
    (e?: FormEvent) => {
      e?.preventDefault();
      const md = formatDialogueForInsert(draft, prefs.insertStyle);
      if (!md) return;

      setDraft('');
      setSentCount((c) => c + 1);

      const animateReveal = prefs.typingSpeed < 4;

      onInsertMarkdown(md, {
        focusEditor: false,
        scrollToInserted: true,
        animateReveal,
        revealSpeedLevel: prefs.typingSpeed,
      });

      const boxEl = boxRef.current;
      if (animateReveal && !prefersReducedMotion() && boxEl && typeof boxEl.animate === 'function') {
        boxEl.animate(
          [
            { transform: 'translateY(0) scale(1)' },
            { transform: 'translateY(-2px) scale(0.995)', offset: 0.35 },
            { transform: 'translateY(0) scale(1)' },
          ],
          {
            duration: 240,
            easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)',
          }
        );
      }

      window.requestAnimationFrame(() => {
        composerRef.current?.focus();
      });
    },
    [draft, onInsertMarkdown, prefs.insertStyle, prefs.typingSpeed]
  );

  const handleComposerKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeBox();
      return;
    }
    if (e.key !== 'Enter') return;
    const mod = e.ctrlKey || e.metaKey;

    if (prefs.sendKey === 'mod-enter') {
      if (mod) {
        e.preventDefault();
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        handleSubmit();
      }
      return;
    }

    if (!e.shiftKey) {
      e.preventDefault();
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      handleSubmit();
    }
  };

  const beginMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    interactionRef.current = {
      kind: 'move',
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origin: liveRectRef.current,
    };
    setIsInteracting(true);
  };

  const beginResize = (dir: ResizeDirection) => (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    interactionRef.current = {
      kind: 'resize',
      dir,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origin: liveRectRef.current,
    };
    setIsInteracting(true);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const active = interactionRef.current;
    if (!active || active.pointerId !== e.pointerId) return;

    const dx = e.clientX - active.startClientX;
    const dy = e.clientY - active.startClientY;
    const vp = getViewportBounds();

    if (active.kind === 'move') {
      setLiveRect(
        clampBoxRect(
          {
            ...active.origin,
            x: active.origin.x + dx,
            y: active.origin.y + dy,
          },
          vp
        )
      );
      return;
    }

    let { x, y, width, height } = active.origin;
    const { dir } = active;

    if (dir.includes('e')) {
      width = active.origin.width + dx;
    }
    if (dir.includes('s')) {
      height = active.origin.height + dy;
    }
    if (dir.includes('w')) {
      const clampedW = Math.max(DIALOGUE_MIN_WIDTH, active.origin.width - dx);
      x = active.origin.x + (active.origin.width - clampedW);
      width = clampedW;
    }
    if (dir.includes('n')) {
      const clampedH = Math.max(DIALOGUE_MIN_HEIGHT, active.origin.height - dy);
      y = active.origin.y + (active.origin.height - clampedH);
      height = clampedH;
    }

    setLiveRect(clampBoxRect({ x, y, width, height }, vp));
  };

  const endInteraction = (e: ReactPointerEvent<HTMLDivElement>) => {
    const active = interactionRef.current;
    if (!active || active.pointerId !== e.pointerId) return;
    interactionRef.current = null;
    setIsInteracting(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if capture was already released
    }
    setBoxRect(liveRectRef.current, true);
  };

  const handleResetPosition = () => {
    resetBoxRect();
    const vp = getViewportBounds();
    setLiveRect(computeDefaultBoxRect(vp, getEditorDropRect?.()));
    composerRef.current?.focus();
  };

  const isQuoteMode = prefs.insertStyle === 'blockquote';

  if (!open) return null;

  return (
    <section
      ref={boxRef}
      aria-label="对话输入框"
      style={{
        left: `${liveRect.x}px`,
        top: `${liveRect.y}px`,
        width: `${liveRect.width}px`,
        height: `${liveRect.height}px`,
      }}
      className={`fixed z-40 flex flex-col rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] shadow-[var(--shadow-popover)] overflow-hidden ${
        isInteracting ? 'select-none' : 'ln-dialogue-float-in'
      }`}
    >
      {/* Draggable Header Bar */}
      <div
        onPointerDown={beginMove}
        onPointerMove={handlePointerMove}
        onPointerUp={endInteraction}
        onPointerCancel={endInteraction}
        onDoubleClick={handleResetPosition}
        title="拖动移动位置，双击恢复默认位置与大小"
        className="h-[34px] shrink-0 px-3 bg-[var(--bg-sidebar)] border-b border-[var(--border-hairline)] flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing select-none"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <GripHorizontal
            className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0"
            aria-hidden="true"
          />
          <span className="text-[12px] font-medium text-[var(--ink-primary)] truncate">
            对话输入
          </span>
          {sentCount > 0 && (
            <span className="ln-badge tabular-nums">{sentCount} 句</span>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <IconButton
            onClick={() =>
              updatePrefs({
                insertStyle: isQuoteMode ? 'paragraph' : 'blockquote',
              })
            }
            tone={isQuoteMode ? 'active' : 'neutral'}
            aria-pressed={isQuoteMode}
            title={isQuoteMode ? '当前以引用块插入（点击切回正文段落）' : '切换为引用块插入'}
            aria-label="切换引用块插入格式"
            className="w-6 h-6"
          >
            <Quote className="w-3.5 h-3.5" aria-hidden="true" />
          </IconButton>

          {storedRect !== null && (
            <IconButton
              onClick={handleResetPosition}
              title="恢复默认位置与大小"
              aria-label="恢复默认位置与大小"
              className="w-6 h-6"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
            </IconButton>
          )}

          <IconButton
            onClick={closeBox}
            title="收起对话输入 (Ctrl+Shift+D)"
            aria-label="收起对话输入"
            className="w-6 h-6"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </IconButton>
        </div>
      </div>

      {/* Composer Form */}
      <form
        onSubmit={handleSubmit}
        className="flex-1 min-h-0 flex flex-col px-3 pt-2.5 pb-2 gap-1.5"
      >
        <textarea
          ref={composerRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleComposerKeyDown}
          aria-label="对话输入框"
          placeholder={
            prefs.sendKey === 'mod-enter'
              ? '像聊天一样说出来，Ctrl+Enter 发送进正文…'
              : '像聊天一样说出来，Enter 直接发送进正文…'
          }
          className="ln-dialogue-textarea ln-scroll flex-1 min-h-0 w-full bg-transparent border-0 resize-none text-[13.5px] leading-[1.6] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)]"
        />

        <div className="shrink-0 flex items-center justify-between gap-2 pt-0.5 pr-3">
          <span className="text-[11px] text-[var(--ink-secondary)] truncate select-none">
            {prefs.sendKey === 'mod-enter'
              ? 'Ctrl+Enter 发送'
              : 'Enter 发送 · Shift+Enter 换行'}
          </span>

          <Button
            type="submit"
            variant="primary"
            size="xs"
            disabled={!draft.trim()}
            title={
              prefs.sendKey === 'mod-enter' ? '发送至正文 (Ctrl+Enter)' : '发送至正文 (Enter)'
            }
            aria-label="发送至正文"
            icon={<SendHorizontal className="w-3 h-3" aria-hidden="true" />}
          >
            发送
          </Button>
        </div>
      </form>

      {/* Edge & Corner Resize Handles */}
      <div
        onPointerDown={beginResize('n')}
        onPointerMove={handlePointerMove}
        onPointerUp={endInteraction}
        onPointerCancel={endInteraction}
        aria-hidden="true"
        className="absolute top-0 inset-x-3 h-1.5 cursor-ns-resize"
      />
      <div
        onPointerDown={beginResize('s')}
        onPointerMove={handlePointerMove}
        onPointerUp={endInteraction}
        onPointerCancel={endInteraction}
        aria-hidden="true"
        className="absolute bottom-0 inset-x-3 h-1.5 cursor-ns-resize"
      />
      <div
        onPointerDown={beginResize('w')}
        onPointerMove={handlePointerMove}
        onPointerUp={endInteraction}
        onPointerCancel={endInteraction}
        aria-hidden="true"
        className="absolute left-0 inset-y-3 w-1.5 cursor-ew-resize"
      />
      <div
        onPointerDown={beginResize('e')}
        onPointerMove={handlePointerMove}
        onPointerUp={endInteraction}
        onPointerCancel={endInteraction}
        aria-hidden="true"
        className="absolute right-0 inset-y-3 w-1.5 cursor-ew-resize"
      />
      <div
        onPointerDown={beginResize('nw')}
        onPointerMove={handlePointerMove}
        onPointerUp={endInteraction}
        onPointerCancel={endInteraction}
        aria-hidden="true"
        className="absolute top-0 left-0 w-3 h-3 cursor-nwse-resize"
      />
      <div
        onPointerDown={beginResize('ne')}
        onPointerMove={handlePointerMove}
        onPointerUp={endInteraction}
        onPointerCancel={endInteraction}
        aria-hidden="true"
        className="absolute top-0 right-0 w-3 h-3 cursor-nesw-resize"
      />
      <div
        onPointerDown={beginResize('sw')}
        onPointerMove={handlePointerMove}
        onPointerUp={endInteraction}
        onPointerCancel={endInteraction}
        aria-hidden="true"
        className="absolute bottom-0 left-0 w-3 h-3 cursor-nesw-resize"
      />
      <div
        onPointerDown={beginResize('se')}
        onPointerMove={handlePointerMove}
        onPointerUp={endInteraction}
        onPointerCancel={endInteraction}
        title="拖动调整大小"
        aria-label="拖动调整对话框大小"
        role="separator"
        className="absolute bottom-0 right-0 w-4 h-4 cursor-nwse-resize flex items-end justify-end p-1 text-[var(--ink-muted)] hover:text-[var(--accent)] transition-colors"
      >
        <svg
          width="8"
          height="8"
          viewBox="0 0 8 8"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M7 1.5L1.5 7M7 4.5L4.5 7"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
        </svg>
      </div>
    </section>
  );
}
