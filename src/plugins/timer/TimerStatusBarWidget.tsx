import { Pause, Play, RotateCcw } from 'lucide-react';
import { IconButton } from '../../components/ui';
import { useAppStore } from '../../stores/useAppStore';
import { formatElapsedMs, useElapsedMs, useTimerStore } from './useTimerStore';

export function TimerStatusBarWidget() {
  const focusMode = useAppStore((s) => s.focusMode);
  const running = useTimerStore((s) => s.running);
  const showInFocusMode = useTimerStore((s) => s.showInFocusMode);
  const toggle = useTimerStore((s) => s.toggle);
  const reset = useTimerStore((s) => s.reset);
  const elapsedMs = useElapsedMs();

  // When Focus Mode is active and the floating Focus Timer pill is enabled,
  // avoid rendering a duplicate timer inside the hover-revealed StatusBar.
  if (focusMode && showInFocusMode) {
    return null;
  }

  const hasElapsed = elapsedMs > 0 || running;
  const formatted = formatElapsedMs(elapsedMs);

  return (
    <div
      role="group"
      aria-label="计时器"
      className="flex items-center gap-1 pr-1.5 mr-0.5 border-r border-[var(--border-hairline)] select-none"
    >
      <button
        type="button"
        onClick={toggle}
        title={running ? '暂停计时' : '启动计时'}
        aria-label={`计时器 ${formatted}，点击${running ? '暂停' : '启动'}`}
        className={`inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded-md font-mono text-[11.5px] tabular-nums transition-colors cursor-pointer hover:bg-[var(--state-hover)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)] ${
          running
            ? 'text-[var(--ink-primary)] font-medium'
            : hasElapsed
            ? 'text-[var(--ink-primary)]'
            : 'text-[var(--ink-secondary)]'
        }`}
      >
        <span
          aria-hidden="true"
          className={`w-1.5 h-1.5 rounded-full shrink-0 transition-colors ${
            running
              ? 'bg-[var(--accent)]'
              : hasElapsed
              ? 'bg-[var(--amber)]'
              : 'bg-[var(--ink-muted)]/55'
          }`}
        />
        <span>{formatted}</span>
      </button>

      <IconButton
        onClick={toggle}
        tone={running ? 'active' : 'neutral'}
        title={running ? '暂停计时' : '启动计时'}
        aria-label={running ? '暂停计时' : '启动计时'}
        className="p-1 rounded-md"
      >
        {running ? (
          <Pause className="w-3 h-3" aria-hidden="true" />
        ) : (
          <Play className="w-3 h-3" aria-hidden="true" />
        )}
      </IconButton>

      {hasElapsed && (
        <IconButton
          onClick={reset}
          title="重置计时"
          aria-label="重置计时"
          className="p-1 rounded-md"
        >
          <RotateCcw className="w-3 h-3" aria-hidden="true" />
        </IconButton>
      )}
    </div>
  );
}

export function TimerFocusWidget() {
  const focusMode = useAppStore((s) => s.focusMode);
  const running = useTimerStore((s) => s.running);
  const showInFocusMode = useTimerStore((s) => s.showInFocusMode);
  const toggle = useTimerStore((s) => s.toggle);
  const reset = useTimerStore((s) => s.reset);
  const elapsedMs = useElapsedMs();

  if (!focusMode || !showInFocusMode) {
    return null;
  }

  const hasElapsed = elapsedMs > 0 || running;
  const formatted = formatElapsedMs(elapsedMs);

  return (
    <div
      role="group"
      aria-label="专注模式计时器"
      className="group fixed bottom-2.5 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 px-2.5 py-1 rounded-full border border-transparent bg-transparent hover:bg-[var(--bg-elevated)] hover:border-[var(--border-hairline)] hover:shadow-[var(--shadow-popover)] focus-within:bg-[var(--bg-elevated)] focus-within:border-[var(--border-hairline)] focus-within:shadow-[var(--shadow-popover)] transition-all duration-200 select-none"
    >
      <button
        type="button"
        onClick={toggle}
        title={running ? '暂停计时' : '启动计时'}
        aria-label={`专注计时 ${formatted}，点击${running ? '暂停' : '启动'}`}
        className={`inline-flex items-center gap-1.5 px-1 py-0.5 rounded font-mono text-[12px] tabular-nums transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${
          running
            ? 'text-[var(--ink-secondary)] group-hover:text-[var(--ink-primary)]'
            : 'text-[var(--ink-muted)] group-hover:text-[var(--ink-primary)]'
        }`}
      >
        <span
          aria-hidden="true"
          className={`w-1.5 h-1.5 rounded-full shrink-0 transition-colors ${
            running
              ? 'bg-[var(--accent)]/85'
              : hasElapsed
              ? 'bg-[var(--amber)]/75'
              : 'bg-[var(--ink-muted)]/40'
          }`}
        />
        <span>{formatted}</span>
      </button>

      <div className="ln-hover-actions flex items-center gap-0.5">
        <IconButton
          onClick={toggle}
          tone={running ? 'active' : 'neutral'}
          title={running ? '暂停计时' : '启动计时'}
          aria-label={running ? '暂停计时' : '启动计时'}
          className="p-1 rounded-full"
        >
          {running ? (
            <Pause className="w-3 h-3" aria-hidden="true" />
          ) : (
            <Play className="w-3 h-3" aria-hidden="true" />
          )}
        </IconButton>

        {hasElapsed && (
          <IconButton
            onClick={reset}
            title="重置计时"
            aria-label="重置计时"
            className="p-1 rounded-full"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
          </IconButton>
        )}
      </div>
    </div>
  );
}
