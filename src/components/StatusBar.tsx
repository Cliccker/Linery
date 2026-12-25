import { Suspense, useMemo } from 'react';
import { Monitor, Moon, Sun, Type } from 'lucide-react';
import { useAppStore } from '../stores/useAppStore';
import { computeWordStats } from '../lib/markdown';
import { getEnabledPlugins } from '../plugins/registry';
import { IconButton } from './ui';
import type { ThemePreference } from '../types';

export function StatusBar() {
  const markdown = useAppStore((s) => s.markdown);
  const isDirty = useAppStore((s) => s.isDirty);
  const isSaving = useAppStore((s) => s.isSaving);
  const lastSavedAt = useAppStore((s) => s.lastSavedAt);
  const currentFilePath = useAppStore((s) => s.currentFilePath);
  const focusMode = useAppStore((s) => s.focusMode);
  const theme = useAppStore((s) => s.theme);
  const fontPreset = useAppStore((s) => s.fontPreset);
  const enabledPlugins = useAppStore((s) => s.enabledPlugins);
  const setTheme = useAppStore((s) => s.setTheme);
  const setFontPreset = useAppStore((s) => s.setFontPreset);

  const stats = useMemo(() => computeWordStats(markdown), [markdown]);
  const statusBarPlugins = useMemo(
    () => getEnabledPlugins(enabledPlugins).filter((p) => Boolean(p.StatusBarWidgets)),
    [enabledPlugins]
  );

  const cycleTheme = () => {
    const order: ThemePreference[] = ['system', 'light', 'dark'];
    const next = order[(order.indexOf(theme) + 1) % order.length];
    setTheme(next);
  };

  const themeLabel =
    theme === 'system' ? '跟随系统' : theme === 'light' ? '浅色' : '深色';

  return (
    <footer
      className={`h-[28px] shrink-0 flex items-center justify-between px-3 border-t border-[var(--border-statusbar)] bg-[var(--bg-sidebar)] text-[11.5px] text-[var(--ink-secondary)] select-none transition-opacity duration-200 ${
        focusMode ? 'opacity-0 hover:opacity-100 focus-within:opacity-100' : 'opacity-100'
      }`}
    >
      <div className="flex items-center gap-3 tabular-nums">
        <span>{stats.totalWords} 字</span>
        <span className="text-[var(--ink-muted)]">·</span>
        <span>{stats.readingMinutes} 分钟阅读</span>
        <span className="text-[var(--ink-muted)] hidden sm:inline">·</span>
        <span className="hidden sm:inline">
          {isSaving ? (
            '保存中…'
          ) : isDirty ? (
            <span className="text-[var(--amber)]">未保存</span>
          ) : currentFilePath ? (
            <span className="text-[var(--sage)]">
              已保存 {lastSavedAt ? `(${lastSavedAt})` : ''}
            </span>
          ) : (
            '临时草稿'
          )}
        </span>
      </div>

      <div className="flex items-center gap-1.5">
        <Suspense fallback={null}>
          {statusBarPlugins.map((plugin) => {
            const Widget = plugin.StatusBarWidgets;
            return Widget ? <Widget key={plugin.id} /> : null;
          })}
        </Suspense>

        <IconButton
          onClick={() => setFontPreset(fontPreset === 'serif' ? 'sans' : 'serif')}
          title="切换正文字体"
          className="px-1.5 py-0.5 text-[11.5px] rounded-[var(--radius-sm)]"
        >
          <Type className="w-3 h-3" aria-hidden="true" />
          <span>{fontPreset === 'serif' ? '衬线体' : '无衬线体'}</span>
        </IconButton>

        <IconButton
          onClick={cycleTheme}
          title={`切换主题（当前：${themeLabel}）`}
          className="px-1.5 py-0.5 text-[11.5px] rounded-[var(--radius-sm)]"
        >
          {theme === 'system' ? (
            <Monitor className="w-3 h-3" aria-hidden="true" />
          ) : theme === 'light' ? (
            <Sun className="w-3 h-3" aria-hidden="true" />
          ) : (
            <Moon className="w-3 h-3" aria-hidden="true" />
          )}
          <span>{themeLabel}</span>
        </IconButton>
      </div>
    </footer>
  );
}
