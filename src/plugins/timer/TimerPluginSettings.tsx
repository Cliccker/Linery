import { Switch } from '../../components/ui';
import { useTimerStore } from './useTimerStore';

export function TimerPluginSettings() {
  const showInFocusMode = useTimerStore((s) => s.showInFocusMode);
  const setShowInFocusMode = useTimerStore((s) => s.setShowInFocusMode);

  return (
    <div className="mt-3 pt-3 border-t border-[var(--border-hairline)] flex flex-col gap-3">
      <div className="flex items-center justify-between gap-4 p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
        <div className="min-w-0">
          <div className="text-[12.5px] font-medium text-[var(--ink-primary)]">
            专注模式显示计时
          </div>
          <div className="text-[11.5px] text-[var(--ink-secondary)] mt-0.5 leading-relaxed">
            进入专注模式后，在屏幕底部静默保留当前计时读数，悬停可暂停或重置。
          </div>
        </div>
        <Switch
          checked={showInFocusMode}
          onChange={setShowInFocusMode}
          ariaLabel="专注模式显示计时"
        />
      </div>

      <p className="text-[11.5px] text-[var(--ink-secondary)] leading-relaxed">
        启用插件后，可在窗口底部状态栏右侧随时启动、暂停或重置计时；计时过程仅在内存中进行，不保存历史记录。
      </p>
    </div>
  );
}
