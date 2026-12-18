import { useMemo } from 'react';
import { Monitor, Moon, Sun, Type } from 'lucide-react';
import { useAppStore } from '../stores/useAppStore';
import { computeWordStats } from '../lib/markdown';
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
  const setTheme = useAppStore((s) => s.setTheme);
  const setFontPreset = useAppStore((s) => s.setFontPreset);

  const stats = useMemo(() => computeWordStats(markdown), [markdown]);

  const cycleTheme = () => {
    const order: ThemePreference[] = ['system', 'light', 'dark'];
    const next = order[(order.indexOf(theme) + 1) % order.length];
    setTheme(next);
  };

  const themeLabel =
    theme === 'system' ? '跟随系统' : theme === 'light' ? '宣纸素墨' : '夜读松烟';

  return (
    <footer
      className={`h-[28px] shrink-0 flex items-center justify-between px-3 border-t border-[var(--border-hairline)] bg-[var(--bg-sidebar)] text-[11.5px] text-[var(--ink-secondary)] select-none transition-opacity duration-200 ${
        focusMode ? 'opacity-0 hover:opacity-100' : 'opacity-100'
      }`}
    >
      <div className="flex items-center gap-3 tabular-nums">
        <span>{stats.totalWords} 字</span>
        <span className="text-[var(--ink-muted)]">·</span>
        <span>约 {stats.readingMinutes} 分钟阅读</span>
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

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setFontPreset(fontPreset === 'serif' ? 'sans' : 'serif')}
          title="切换正文阅读字体（衬线 / 无衬线）"
          className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors"
        >
          <Type className="w-3 h-3" />
          <span>{fontPreset === 'serif' ? '衬线' : '无衬线'}</span>
        </button>

        <button
          type="button"
          onClick={cycleTheme}
          title={`当前主题：${themeLabel}（点击切换）`}
          className="flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] transition-colors"
        >
          {theme === 'system' ? (
            <Monitor className="w-3 h-3" />
          ) : theme === 'light' ? (
            <Sun className="w-3 h-3" />
          ) : (
            <Moon className="w-3 h-3" />
          )}
          <span>{themeLabel}</span>
        </button>
      </div>
    </footer>
  );
}
