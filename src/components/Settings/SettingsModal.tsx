import { Suspense, useCallback, useEffect, useId, useRef, useState } from 'react';
import { confirm } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  ArrowLeft,
  ChevronRight,
  Download,
  ExternalLink,
  HardDrive,
  Info,
  Keyboard,
  Monitor,
  Moon,
  Palette,
  Puzzle,
  RefreshCw,
  SlidersHorizontal,
  Sun,
  Trash2,
} from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import { api, extractErrorMessage } from '../../lib/tauri';
import { BUILTIN_PLUGINS, getEnabledPlugins } from '../../plugins/registry';
import type { LineryPlugin, PluginLocalDataInfo } from '../../plugins/types';
import {
  APP_AUTHOR,
  APP_AUTHOR_URL,
  APP_LICENSE,
  APP_LICENSE_URL,
  APP_NAME,
  APP_VERSION,
  GITHUB_REPO_URL,
} from '../../lib/appInfo';
import { Button, SegmentedControl, Switch, type SegmentedOption } from '../ui';
import type {
  AppPreferences,
  FontPreset,
  PandocEnvInfo,
  SettingsTab,
  ThemePreference,
} from '../../types';

const GENERAL_NAV_ITEMS: { id: SettingsTab; label: string; icon: typeof Palette }[] = [
  { id: 'general', label: '外观与编辑', icon: Palette },
  { id: 'export', label: 'Pandoc 导出', icon: Download },
  { id: 'shortcuts', label: '快捷键', icon: Keyboard },
  { id: 'about', label: '关于', icon: Info },
];

const THEME_OPTIONS: SegmentedOption<ThemePreference>[] = [
  {
    id: 'system',
    label: (
      <>
        <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
        <span>跟随系统</span>
      </>
    ),
  },
  {
    id: 'light',
    label: (
      <>
        <Sun className="w-3.5 h-3.5" aria-hidden="true" />
        <span>浅色</span>
      </>
    ),
  },
  {
    id: 'dark',
    label: (
      <>
        <Moon className="w-3.5 h-3.5" aria-hidden="true" />
        <span>深色</span>
      </>
    ),
  },
];

const FONT_OPTIONS: SegmentedOption<FontPreset>[] = [
  { id: 'serif', label: '衬线体' },
  { id: 'sans', label: '无衬线体' },
];

const SHORTCUTS = [
  { keys: 'Ctrl / Cmd + ,', desc: '打开或关闭设置' },
  { keys: 'Ctrl / Cmd + /', desc: '切换编辑模式（实时渲染 / 纯源码）' },
  { keys: 'Ctrl / Cmd + S', desc: '保存文档' },
  { keys: 'Ctrl / Cmd + Shift + S', desc: '另存为文档' },
  { keys: 'Ctrl / Cmd + N', desc: '新建文档' },
  { keys: 'Ctrl / Cmd + O', desc: '打开文档' },
  { keys: 'Ctrl / Cmd + Shift + O', desc: '打开工作区' },
  { keys: 'Ctrl / Cmd + P', desc: '切换文档' },
  { keys: 'Ctrl / Cmd + \\', desc: '切换左侧栏（文档 / 大纲）' },
  { keys: 'Ctrl / Cmd + E', desc: '导出文档' },
  { keys: 'Ctrl / Cmd + Shift + J', desc: '切换专注模式（Esc 退出）' },
];

interface SettingsModalProps {
  onCheckUpdates: () => void;
}

export function SettingsModal({ onCheckUpdates }: SettingsModalProps) {
  const open = useAppStore((s) => s.settingsModalOpen);
  const tab = useAppStore((s) => s.settingsTab);
  const theme = useAppStore((s) => s.theme);
  const fontPreset = useAppStore((s) => s.fontPreset);
  const preferences = useAppStore((s) => s.preferences);
  const enabledPlugins = useAppStore((s) => s.enabledPlugins);
  const updaterEnv = useAppStore((s) => s.updaterEnv);

  const setOpen = useAppStore((s) => s.setSettingsModalOpen);
  const setTab = useAppStore((s) => s.setSettingsTab);
  const setTheme = useAppStore((s) => s.setTheme);
  const setFontPreset = useAppStore((s) => s.setFontPreset);
  const setPreferences = useAppStore((s) => s.setPreferences);
  const setPluginEnabled = useAppStore((s) => s.setPluginEnabled);
  const startTypographyAdjust = useAppStore((s) => s.startTypographyAdjust);
  const showToast = useAppStore((s) => s.showToast);

  const backBtnRef = useRef<HTMLButtonElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const disableDialogRef = useRef<HTMLDialogElement | null>(null);
  const lastDetectedPandocPathRef = useRef<string | null>(null);
  const defaultModeId = useId();
  const autoSaveDelayId = useId();
  const pluginDataLoadedRef = useRef(false);

  const [pandocEnv, setPandocEnv] = useState<PandocEnvInfo | null>(null);
  const [pandocDetecting, setPandocDetecting] = useState(false);
  const [pluginDataMap, setPluginDataMap] = useState<Record<string, PluginLocalDataInfo>>({});
  const [pluginDataLoading, setPluginDataLoading] = useState(false);
  const [clearingPluginId, setClearingPluginId] = useState<string | null>(null);
  const [selectedPluginId, setSelectedPluginId] = useState<string | null>(null);
  const [pendingDisable, setPendingDisable] = useState<{
    plugin: LineryPlugin;
    info: PluginLocalDataInfo;
  } | null>(null);

  const refreshPluginData = useCallback(async () => {
    setPluginDataLoading(true);
    try {
      const entries = await Promise.all(
        BUILTIN_PLUGINS.filter((p) => Boolean(p.getLocalDataInfo)).map(async (p) => {
          try {
            const info = await p.getLocalDataInfo!();
            return [p.id, info] as const;
          } catch {
            return [p.id, { hasData: false, summary: '暂无本地数据', sizeBytes: 0 }] as const;
          }
        })
      );
      setPluginDataMap(Object.fromEntries(entries));
    } finally {
      setPluginDataLoading(false);
    }
  }, []);

  // Move focus cleanly into the full-window settings view when opened and restore on close
  useEffect(() => {
    if (!open) return;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = window.requestAnimationFrame(() => {
      backBtnRef.current?.focus();
    });
    return () => {
      window.cancelAnimationFrame(frame);
      if (previouslyFocused) {
        window.requestAnimationFrame(() => {
          if (previouslyFocused.isConnected && !previouslyFocused.closest('[inert]')) {
            previouslyFocused.focus();
          }
        });
      }
    };
  }, [open]);

  // Reset scroll to top when switching settings pages
  useEffect(() => {
    if (!open) return;
    scrollContainerRef.current?.scrollTo({ top: 0 });
  }, [open, tab, selectedPluginId]);

  useEffect(() => {
    const dialog = disableDialogRef.current;
    if (!dialog) return;
    if (pendingDisable && !dialog.open) {
      dialog.showModal();
    } else if (!pendingDisable && dialog.open) {
      dialog.close();
    }
  }, [pendingDisable]);

  useEffect(() => {
    if (!open) {
      lastDetectedPandocPathRef.current = null;
      pluginDataLoadedRef.current = false;
      setPandocEnv(null);
      setPandocDetecting(false);
      setSelectedPluginId(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open || tab !== 'export') return;
    const targetPath = preferences.pandocPath.trim();
    if (lastDetectedPandocPathRef.current === targetPath) return;

    let cancelled = false;
    setPandocDetecting(true);
    const timer = window.setTimeout(() => {
      api
        .detectPandoc(targetPath || null)
        .then((info) => {
          if (cancelled) return;
          lastDetectedPandocPathRef.current = targetPath;
          setPandocEnv(info);
        })
        .catch(() => {
          if (cancelled) return;
          setPandocEnv({ available: false, path: null, version: null, pdfEngines: [] });
        })
        .finally(() => {
          if (!cancelled) setPandocDetecting(false);
        });
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, tab, preferences.pandocPath]);

  useEffect(() => {
    if (!open || tab !== 'plugins') return;
    if (pluginDataLoadedRef.current) return;
    pluginDataLoadedRef.current = true;
    refreshPluginData();
  }, [open, tab, refreshPluginData]);

  const updatePref = <K extends keyof AppPreferences>(key: K, value: AppPreferences[K]) => {
    setPreferences({ [key]: value } as Partial<AppPreferences>);
    api.setSetting(`pref.${key}`, String(value)).catch(() => {});
  };

  const applyPluginToggle = (plugin: LineryPlugin, next: boolean) => {
    if (!next) {
      plugin.onDisable?.();
    }
    setPluginEnabled(plugin.id, next);
    if (next) {
      plugin.onEnable?.();
    }
    api.setSetting(`plugin.${plugin.id}.enabled`, String(next)).catch(() => {});
    showToast(`${next ? '已启用' : '已停用'}插件：${plugin.name}`, 'info');
  };

  const togglePlugin = async (pluginId: string, next: boolean) => {
    const plugin = BUILTIN_PLUGINS.find((p) => p.id === pluginId);
    if (!plugin) return;

    if (!next && plugin.getLocalDataInfo && plugin.clearLocalData) {
      try {
        const info = await plugin.getLocalDataInfo();
        setPluginDataMap((prev) => ({ ...prev, [plugin.id]: info }));
        if (info.hasData) {
          setPendingDisable({ plugin, info });
          return;
        }
      } catch {
        // Fall through to disable directly if inspection fails
      }
    }

    applyPluginToggle(plugin, next);
  };

  const handleConfirmDisable = async (shouldClearData: boolean) => {
    if (!pendingDisable) return;
    const { plugin } = pendingDisable;
    setPendingDisable(null);

    if (shouldClearData && plugin.clearLocalData) {
      setClearingPluginId(plugin.id);
      try {
        const msg = await plugin.clearLocalData();
        plugin.onDisable?.();
        setPluginEnabled(plugin.id, false);
        api.setSetting(`plugin.${plugin.id}.enabled`, 'false').catch(() => {});
        showToast(msg || `已停用「${plugin.name}」并清理本地数据`, 'info');
        await refreshPluginData();
      } catch (err) {
        showToast(`清理数据失败：${extractErrorMessage(err)}`, 'error');
      } finally {
        setClearingPluginId(null);
      }
      return;
    }

    applyPluginToggle(plugin, false);
  };

  const handleClearPluginData = async (plugin: LineryPlugin) => {
    if (!plugin.clearLocalData) return;
    const ok = await confirm(
      `清理「${plugin.name}」在本地保存的全部数据后，需要时可重新下载或导入，是否继续？`,
      {
        title: `清理「${plugin.name}」本地数据`,
        kind: 'warning',
        okLabel: '清理数据',
        cancelLabel: '取消',
      }
    );
    if (!ok) return;

    setClearingPluginId(plugin.id);
    try {
      const msg = await plugin.clearLocalData();
      showToast(msg || `已清理「${plugin.name}」本地数据`, 'info');
      await refreshPluginData();
    } catch (err) {
      showToast(`清理数据失败：${extractErrorMessage(err)}`, 'error');
    } finally {
      setClearingPluginId(null);
    }
  };

  if (!open) return null;

  const activePluginsList = getEnabledPlugins(enabledPlugins);
  const selectedPlugin =
    tab === 'plugins' && selectedPluginId
      ? BUILTIN_PLUGINS.find((p) => p.id === selectedPluginId) ?? null
      : null;

  return (
    <>
      <section
        role="region"
        aria-labelledby="settings-view-title"
        className="ln-settings-view fixed inset-0 z-50 flex overflow-hidden bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
      >
        {/* Left Navigation Rail */}
        <aside className="w-[244px] shrink-0 border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)] flex flex-col select-none">
          {/* Return to Writing Header */}
          <div className="h-[52px] shrink-0 px-3 flex items-center justify-between border-b border-[var(--border-hairline)]">
            <button
              ref={backBtnRef}
              type="button"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 px-2 py-1.5 rounded-lg text-[13px] font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4 text-[var(--ink-secondary)]" aria-hidden="true" />
              <span>返回写作</span>
            </button>
            <div className="flex items-center gap-2">
              <span className="text-[12px] font-medium text-[var(--ink-secondary)]">设置</span>
              <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-[10.5px] font-mono text-[var(--ink-secondary)]">
                Esc
              </kbd>
            </div>
          </div>

          <nav
            aria-label="设置导航"
            className="ln-scroll flex-1 min-h-0 overflow-y-auto px-2.5 py-3 flex flex-col gap-5"
          >
            {/* Group 1: General */}
            <div className="flex flex-col gap-0.5">
              <div className="px-2.5 pb-1 text-[11px] font-medium text-[var(--ink-secondary)] tracking-wide">
                通用
              </div>
              {GENERAL_NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      setTab(item.id);
                      setSelectedPluginId(null);
                    }}
                    className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--bg-active)] text-[var(--ink-primary)] font-medium'
                        : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        active ? 'text-[var(--accent)]' : 'text-[var(--ink-muted)]'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Group 2: Plugins + Direct Shortcuts to Enabled Plugins */}
            <div className="pt-3 border-t border-[var(--border-hairline)] flex flex-col gap-0.5">
              <button
                type="button"
                aria-current={tab === 'plugins' && selectedPluginId === null ? 'page' : undefined}
                onClick={() => {
                  setTab('plugins');
                  setSelectedPluginId(null);
                }}
                className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[13px] text-left transition-colors cursor-pointer ${
                  tab === 'plugins' && selectedPluginId === null
                    ? 'bg-[var(--bg-active)] text-[var(--ink-primary)] font-medium'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Puzzle
                    className={`w-4 h-4 shrink-0 ${
                      tab === 'plugins' && selectedPluginId === null
                        ? 'text-[var(--accent)]'
                        : 'text-[var(--ink-muted)]'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="truncate">插件</span>
                </span>
                <span className="text-[11px] text-[var(--ink-secondary)] tabular-nums shrink-0">
                  {activePluginsList.length} / {BUILTIN_PLUGINS.length}
                </span>
              </button>

              {activePluginsList.length > 0 && (
                <div className="mt-1 ml-3 pl-2.5 border-l border-[var(--border-hairline)] flex flex-col gap-0.5">
                  {activePluginsList.map((plugin) => {
                    const PluginIcon = plugin.Icon ?? Puzzle;
                    const active = tab === 'plugins' && selectedPluginId === plugin.id;
                    return (
                      <button
                        key={plugin.id}
                        type="button"
                        aria-current={active ? 'page' : undefined}
                        onClick={() => {
                          setTab('plugins');
                          setSelectedPluginId(plugin.id);
                        }}
                        className={`flex items-center gap-2 px-2 py-1.5 rounded-lg text-[12.5px] text-left transition-colors cursor-pointer ${
                          active
                            ? 'bg-[var(--bg-active)] text-[var(--ink-primary)] font-medium'
                            : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        <PluginIcon
                          className={`w-3.5 h-3.5 shrink-0 ${
                            active ? 'text-[var(--accent)]' : 'text-[var(--ink-muted)]'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{plugin.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </nav>

          {/* Subtle Version Footer */}
          <div className="shrink-0 px-4 py-3 border-t border-[var(--border-hairline)] flex items-center justify-between text-[11.5px] text-[var(--ink-secondary)]">
            <span className="font-medium text-[var(--ink-primary)]">{APP_NAME}</span>
            <div className="flex items-center gap-1.5 tabular-nums font-mono">
              <span>v{APP_VERSION}</span>
              {updaterEnv?.isPortable && (
                <span className="ln-badge font-sans !text-[10px] !py-0">便携</span>
              )}
            </div>
          </div>
        </aside>

        {/* Right Spacious Content Canvas */}
        <div
          ref={scrollContainerRef}
          className="ln-scroll flex-1 min-w-0 overflow-y-auto bg-[var(--bg-canvas)]"
        >
          <div className="mx-auto w-full max-w-[760px] px-8 sm:px-12 py-9 pb-16 flex flex-col gap-7 text-[13px]">
            {/* 1. 外观与编辑 */}
            {tab === 'general' && (
              <>
                <header className="pb-4 border-b border-[var(--border-hairline)]">
                  <h1
                    id="settings-view-title"
                    className="text-[20px] font-semibold tracking-tight text-[var(--ink-primary)]"
                  >
                    外观与编辑
                  </h1>
                  <p className="text-[12.5px] text-[var(--ink-secondary)] mt-1">
                    调整纸墨主题、阅读字体、排版间距与自动保存策略。
                  </p>
                </header>

                <section className="flex flex-col gap-2.5">
                  <h2 className="text-[12.5px] font-semibold text-[var(--ink-secondary)]">
                    纸墨外观
                  </h2>
                  <div className="rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)]">
                    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[var(--ink-primary)]">
                          主题色彩
                        </div>
                        <div className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
                          默认跟随系统切换浅色与深色纸墨主题
                        </div>
                      </div>
                      <SegmentedControl
                        value={theme}
                        onChange={setTheme}
                        options={THEME_OPTIONS}
                        ariaLabel="主题色彩"
                        className="shrink-0"
                        itemClassName="px-2.5 py-1 whitespace-nowrap"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[var(--ink-primary)]">
                          正文阅读字体
                        </div>
                        <div className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
                          适用于实时渲染模式的正文排版
                        </div>
                      </div>
                      <SegmentedControl
                        value={fontPreset}
                        onChange={setFontPreset}
                        options={FONT_OPTIONS}
                        ariaLabel="正文阅读字体"
                        className="shrink-0"
                        itemClassName="px-3 py-1 whitespace-nowrap"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[var(--ink-primary)]">
                          行距与页宽
                        </div>
                        <div className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
                          调节时暂时返回当前文档，拖动滑块实时预览排版效果
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="ln-badge tabular-nums">
                          {preferences.editorLineHeight.toFixed(2)} · {preferences.editorPageWidth}px
                        </span>
                        <Button
                          variant="default"
                          size="sm"
                          icon={<SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent)]" />}
                          onClick={startTypographyAdjust}
                        >
                          调节行距与页宽
                        </Button>
                      </div>
                    </div>
                  </div>
                </section>

                <section className="flex flex-col gap-2.5">
                  <h2 className="text-[12.5px] font-semibold text-[var(--ink-secondary)]">
                    编辑器与保存
                  </h2>
                  <div className="rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)]">
                    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                      <div className="min-w-0">
                        <label
                          htmlFor={defaultModeId}
                          className="text-[13px] font-medium text-[var(--ink-primary)] block"
                        >
                          默认启动编辑模式
                        </label>
                        <div className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
                          写作中可随时按 Ctrl + / 切换
                        </div>
                      </div>
                      <select
                        id={defaultModeId}
                        value={preferences.defaultMode}
                        onChange={(e) =>
                          updatePref('defaultMode', e.target.value as 'wysiwyg' | 'source')
                        }
                        className="ln-select px-3 py-1.5 text-[12.5px] shrink-0"
                      >
                        <option value="wysiwyg">实时渲染模式</option>
                        <option value="source">纯源码模式</option>
                      </select>
                    </div>

                    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[var(--ink-primary)]">
                          自动保存
                        </div>
                        <div className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
                          停止输入后自动保存，遇到外部修改冲突时自动暂停
                        </div>
                      </div>
                      <Switch
                        checked={preferences.autoSaveEnabled}
                        onChange={(checked) => updatePref('autoSaveEnabled', checked)}
                        ariaLabel="自动保存"
                        className="shrink-0"
                      />
                    </div>

                    {preferences.autoSaveEnabled && (
                      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                        <label
                          htmlFor={autoSaveDelayId}
                          className="text-[13px] font-medium text-[var(--ink-primary)]"
                        >
                          自动保存延迟
                        </label>
                        <select
                          id={autoSaveDelayId}
                          value={preferences.autoSaveDelayMs}
                          onChange={(e) => updatePref('autoSaveDelayMs', Number(e.target.value))}
                          className="ln-select px-3 py-1.5 text-[12.5px] tabular-nums shrink-0"
                        >
                          <option value={800}>0.8 秒</option>
                          <option value={1200}>1.2 秒（推荐）</option>
                          <option value={3000}>3 秒</option>
                          <option value={5000}>5 秒</option>
                        </select>
                      </div>
                    )}
                  </div>
                </section>
              </>
            )}

            {/* 2. Pandoc 导出 */}
            {tab === 'export' && (
              <>
                <header className="pb-4 border-b border-[var(--border-hairline)]">
                  <h1
                    id="settings-view-title"
                    className="text-[20px] font-semibold tracking-tight text-[var(--ink-primary)]"
                  >
                    Pandoc 导出
                  </h1>
                  <p className="text-[12.5px] text-[var(--ink-secondary)] mt-1">
                    {pandocDetecting || pandocEnv === null
                      ? '正在检测 Pandoc 环境…'
                      : pandocEnv.available
                      ? `已就绪：${pandocEnv.version ?? 'Pandoc'}${
                          pandocEnv.pdfEngines.length > 0
                            ? ` · PDF 引擎：${pandocEnv.pdfEngines.join(', ')}`
                            : ' · 未检测到本地 PDF 引擎'
                        }`
                      : '未检测到 Pandoc，请在下方指定程序路径。'}
                  </p>
                </header>

                <section className="rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-hairline)] p-5 flex flex-col gap-4">
                  <label className="flex flex-col gap-1.5">
                    <span className="text-[12.5px] font-medium text-[var(--ink-primary)]">
                      Pandoc 程序路径（留空则自动查找）
                    </span>
                    <input
                      value={preferences.pandocPath}
                      onChange={(e) => updatePref('pandocPath', e.target.value)}
                      placeholder="pandoc"
                      className="ln-input px-3 py-2 text-[12.5px]"
                    />
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="flex flex-col gap-1.5">
                      <span className="text-[12.5px] font-medium text-[var(--ink-primary)]">
                        默认导出格式
                      </span>
                      <select
                        value={preferences.pandocDefaultFormat}
                        onChange={(e) => updatePref('pandocDefaultFormat', e.target.value)}
                        className="ln-select px-3 py-2 text-[12.5px]"
                      >
                        <option value="docx">Word 文档 (.docx)</option>
                        <option value="html">网页文档 (.html)</option>
                        <option value="pdf">PDF 文档 (.pdf)</option>
                        <option value="epub">电子书 (.epub)</option>
                        <option value="latex">LaTeX (.tex)</option>
                        <option value="rtf">RTF 富文本 (.rtf)</option>
                      </select>
                    </label>

                    <label className="flex flex-col gap-1.5">
                      <span className="text-[12.5px] font-medium text-[var(--ink-primary)]">
                        默认 PDF 引擎
                      </span>
                      <input
                        value={preferences.pandocDefaultPdfEngine}
                        onChange={(e) => updatePref('pandocDefaultPdfEngine', e.target.value)}
                        placeholder={pandocEnv?.pdfEngines[0] ?? '如 typst 或 xelatex'}
                        className="ln-input px-3 py-2 text-[12.5px]"
                      />
                    </label>
                  </div>

                  <label className="flex flex-col gap-1.5">
                    <span className="text-[12.5px] font-medium text-[var(--ink-primary)]">
                      默认 Word 样式模板
                    </span>
                    <input
                      value={preferences.pandocDefaultReferenceDoc}
                      onChange={(e) => updatePref('pandocDefaultReferenceDoc', e.target.value)}
                      placeholder="可选：本地 .docx 模板路径"
                      className="ln-input px-3 py-2 text-[12.5px]"
                    />
                  </label>

                  <label className="flex flex-col gap-1.5">
                    <span className="text-[12.5px] font-medium text-[var(--ink-primary)]">
                      自定义命令行参数
                    </span>
                    <input
                      value={preferences.pandocDefaultExtraArgs}
                      onChange={(e) => updatePref('pandocDefaultExtraArgs', e.target.value)}
                      placeholder="例如 --shift-heading-level-by=-1"
                      className="ln-input px-3 py-2 text-[12.5px]"
                    />
                  </label>

                  <div className="pt-2 border-t border-[var(--border-hairline)] flex flex-col gap-2.5">
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={preferences.pandocDefaultToc}
                        onChange={(e) => updatePref('pandocDefaultToc', e.target.checked)}
                        className="accent-[var(--accent)]"
                      />
                      <span>导出时默认生成目录</span>
                    </label>
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={preferences.pandocDefaultNumberSections}
                        onChange={(e) =>
                          updatePref('pandocDefaultNumberSections', e.target.checked)
                        }
                        className="accent-[var(--accent)]"
                      />
                      <span>导出时默认启用章节自动编号</span>
                    </label>
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={preferences.pandocDefaultEmbedPaperCss}
                        onChange={(e) =>
                          updatePref('pandocDefaultEmbedPaperCss', e.target.checked)
                        }
                        className="accent-[var(--accent)]"
                      />
                      <span>导出网页文档时默认内嵌纸墨阅读样式</span>
                    </label>
                  </div>
                </section>
              </>
            )}

            {/* 3. 插件（总览 / 单插件详情） */}
            {tab === 'plugins' &&
              (() => {
                if (selectedPlugin) {
                  const isEnabled =
                    enabledPlugins[selectedPlugin.id] ?? selectedPlugin.defaultEnabled;
                  const SettingsSection = selectedPlugin.SettingsSection;
                  const PluginIcon = selectedPlugin.Icon ?? Puzzle;
                  const localInfo = pluginDataMap[selectedPlugin.id];
                  const isClearing = clearingPluginId === selectedPlugin.id;

                  return (
                    <>
                      <header className="pb-4 border-b border-[var(--border-hairline)] flex flex-col gap-2">
                        <div>
                          <Button
                            variant="ghost"
                            size="xs"
                            icon={<ArrowLeft className="w-3.5 h-3.5" />}
                            onClick={() => setSelectedPluginId(null)}
                            className="-ml-1.5"
                          >
                            插件
                          </Button>
                        </div>
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex items-start gap-3.5 min-w-0">
                            <div
                              className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                                isEnabled
                                  ? 'bg-[var(--accent-soft)] border-[var(--accent)]/25 text-[var(--accent)]'
                                  : 'bg-[var(--bg-sidebar)] border-[var(--border-hairline)] text-[var(--ink-muted)]'
                              }`}
                            >
                              <PluginIcon className="w-5 h-5" aria-hidden="true" />
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <h1
                                  id="settings-view-title"
                                  className="text-[20px] font-semibold tracking-tight text-[var(--ink-primary)]"
                                >
                                  {selectedPlugin.name}
                                </h1>
                                <span className="ln-badge tabular-nums font-mono">
                                  v{selectedPlugin.version}
                                </span>
                                {isEnabled && (
                                  <span className="ln-badge !bg-[var(--sage-soft)] !border-[var(--sage-border)] !text-[var(--sage)]">
                                    已启用
                                  </span>
                                )}
                              </div>
                              <p className="text-[12.5px] text-[var(--ink-secondary)] mt-1 leading-relaxed">
                                {selectedPlugin.description}
                              </p>
                            </div>
                          </div>

                          <Switch
                            checked={isEnabled}
                            onChange={(checked) => togglePlugin(selectedPlugin.id, checked)}
                            ariaLabel={`启用或停用 ${selectedPlugin.name}`}
                            className="mt-1.5 shrink-0"
                          />
                        </div>
                      </header>

                      {SettingsSection ? (
                        <div className="rounded-xl p-5 bg-[var(--bg-sidebar)] border border-[var(--border-hairline)]">
                          {isEnabled ? (
                            <Suspense
                              fallback={
                                <div className="text-[12.5px] text-[var(--ink-secondary)]">
                                  正在加载插件设置…
                                </div>
                              }
                            >
                              <div className="[&>div:first-child]:!mt-0 [&>div:first-child]:!pt-0 [&>div:first-child]:!border-t-0">
                                <SettingsSection />
                              </div>
                            </Suspense>
                          ) : (
                            <div className="text-[12.5px] text-[var(--ink-secondary)]">
                              开启右上角开关后，即可配置该插件的详细选项。
                            </div>
                          )}
                        </div>
                      ) : null}

                      {selectedPlugin.getLocalDataInfo && (
                        <div className="rounded-xl px-5 py-4 bg-[var(--bg-sidebar)] border border-[var(--border-hairline)] flex items-center justify-between gap-4">
                          <div className="min-w-0">
                            <div className="text-[13px] font-medium text-[var(--ink-primary)] flex items-center gap-1.5">
                              <HardDrive className="w-3.5 h-3.5 text-[var(--ink-secondary)]" />
                              <span>本地数据占用</span>
                            </div>
                            <div className="text-[12px] text-[var(--ink-secondary)] mt-0.5 tabular-nums">
                              {localInfo ? localInfo.summary : '正在读取…'}
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Button
                              variant="default"
                              size="xs"
                              loading={pluginDataLoading}
                              icon={<RefreshCw className="w-3 h-3" />}
                              onClick={() => refreshPluginData()}
                            >
                              刷新
                            </Button>
                            {selectedPlugin.clearLocalData && (
                              <Button
                                variant="danger-outline"
                                size="xs"
                                loading={isClearing}
                                disabled={!localInfo?.hasData}
                                icon={<Trash2 className="w-3 h-3" />}
                                onClick={() => handleClearPluginData(selectedPlugin)}
                              >
                                {isClearing ? '清理中…' : '清理数据'}
                              </Button>
                            )}
                          </div>
                        </div>
                      )}
                    </>
                  );
                }

                return (
                  <>
                    <header className="pb-4 border-b border-[var(--border-hairline)] flex items-end justify-between gap-4">
                      <div>
                        <h1
                          id="settings-view-title"
                          className="text-[20px] font-semibold tracking-tight text-[var(--ink-primary)]"
                        >
                          插件
                        </h1>
                        <p className="text-[12.5px] text-[var(--ink-secondary)] mt-1">
                          按需启用插件，点击卡片可进入详细配置；停用插件后不会在编辑界面留下残留。
                        </p>
                      </div>
                      <span className="ln-badge tabular-nums shrink-0">
                        已启用 {activePluginsList.length} / {BUILTIN_PLUGINS.length}
                      </span>
                    </header>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                      {BUILTIN_PLUGINS.map((plugin) => {
                        const isEnabled = enabledPlugins[plugin.id] ?? plugin.defaultEnabled;
                        const PluginIcon = plugin.Icon ?? Puzzle;
                        return (
                          <div
                            key={plugin.id}
                            className="rounded-xl p-4 bg-[var(--bg-sidebar)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] transition-colors flex flex-col justify-between gap-3.5"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <button
                                type="button"
                                onClick={() => setSelectedPluginId(plugin.id)}
                                className="flex-1 min-w-0 flex items-start gap-3 text-left cursor-pointer rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                              >
                                <div
                                  className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                                    isEnabled
                                      ? 'bg-[var(--accent-soft)] border-[var(--accent)]/25 text-[var(--accent)]'
                                      : 'bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--ink-muted)]'
                                  }`}
                                >
                                  <PluginIcon className="w-4 h-4" aria-hidden="true" />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-[13.5px] font-semibold text-[var(--ink-primary)] truncate">
                                      {plugin.name}
                                    </span>
                                    <span className="ln-badge tabular-nums font-mono shrink-0">
                                      v{plugin.version}
                                    </span>
                                  </div>
                                  <p className="text-[12px] text-[var(--ink-secondary)] mt-1 leading-relaxed line-clamp-2">
                                    {plugin.description}
                                  </p>
                                </div>
                              </button>

                              <Switch
                                checked={isEnabled}
                                onChange={(checked) => togglePlugin(plugin.id, checked)}
                                ariaLabel={`启用或停用 ${plugin.name}`}
                                className="mt-0.5 shrink-0"
                              />
                            </div>

                            <div className="pt-2.5 border-t border-[var(--border-hairline)] flex items-center justify-between gap-2">
                              <span
                                className={`text-[11.5px] ${
                                  isEnabled
                                    ? 'text-[var(--sage)] font-medium'
                                    : 'text-[var(--ink-secondary)]'
                                }`}
                              >
                                {isEnabled ? '已启用' : '未启用'}
                              </span>
                              <button
                                type="button"
                                onClick={() => setSelectedPluginId(plugin.id)}
                                aria-label={`打开 ${plugin.name} 设置`}
                                className="inline-flex items-center gap-1 text-[12px] text-[var(--ink-secondary)] hover:text-[var(--accent)] transition-colors cursor-pointer"
                              >
                                <span>插件设置</span>
                                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                );
              })()}

            {/* 4. 快捷键 */}
            {tab === 'shortcuts' && (
              <>
                <header className="pb-4 border-b border-[var(--border-hairline)]">
                  <h1
                    id="settings-view-title"
                    className="text-[20px] font-semibold tracking-tight text-[var(--ink-primary)]"
                  >
                    快捷键
                  </h1>
                  <p className="text-[12.5px] text-[var(--ink-secondary)] mt-1">
                    常用编辑、窗口操作与已启用插件快捷键一览。
                  </p>
                </header>

                <div className="rounded-xl border border-[var(--border-hairline)] overflow-hidden divide-y divide-[var(--border-hairline)]">
                  {[
                    ...SHORTCUTS,
                    ...getEnabledPlugins(enabledPlugins).flatMap((p) => p.shortcuts ?? []),
                  ].map((row, idx) => (
                    <div
                      key={`${row.keys}-${row.desc}`}
                      className={`flex items-center justify-between px-4 py-2.5 text-[13px] ${
                        idx % 2 === 0 ? 'bg-[var(--bg-canvas)]' : 'bg-[var(--bg-sidebar)]'
                      }`}
                    >
                      <span className="text-[var(--ink-secondary)]">{row.desc}</span>
                      <kbd className="px-2 py-0.5 rounded bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-[11.5px] font-mono text-[var(--ink-primary)]">
                        {row.keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </>
            )}

            {/* 5. 关于 */}
            {tab === 'about' && (
              <>
                <header className="pb-4 border-b border-[var(--border-hairline)]">
                  <h1
                    id="settings-view-title"
                    className="text-[20px] font-semibold tracking-tight text-[var(--ink-primary)]"
                  >
                    关于 {APP_NAME}
                  </h1>
                  <p className="text-[12.5px] text-[var(--ink-secondary)] mt-1">
                    轻盈的创意写作工具，让界面退居文字之后。
                  </p>
                </header>

                {/* Version & Updates Card */}
                <div className="rounded-xl p-5 bg-[var(--bg-sidebar)] border border-[var(--border-hairline)] flex flex-col gap-3.5">
                  <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[15px] font-semibold text-[var(--ink-primary)]">
                          {APP_NAME}
                        </span>
                        <span className="ln-badge tabular-nums font-mono">v{APP_VERSION}</span>
                        {updaterEnv?.isPortable && <span className="ln-badge">便携版</span>}
                      </div>
                      <p className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
                        当前应用版本与更新设置
                      </p>
                    </div>
                    <Button
                      variant="default"
                      size="sm"
                      icon={<RefreshCw className="w-3.5 h-3.5 text-[var(--accent)]" />}
                      onClick={() => {
                        setOpen(false);
                        onCheckUpdates();
                      }}
                    >
                      检查更新
                    </Button>
                  </div>

                  <div className="border-t border-[var(--border-hairline)] pt-3.5 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[13px] font-medium text-[var(--ink-primary)]">
                        启动时自动检查更新
                      </div>
                      <div className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
                        启动时发现新版本将自动提示，关闭后仍可随时手动检查
                      </div>
                    </div>
                    <Switch
                      checked={preferences.autoCheckUpdate}
                      onChange={(checked) => updatePref('autoCheckUpdate', checked)}
                      ariaLabel="启动时自动检查更新"
                    />
                  </div>
                </div>

                {/* Author & Open-Source License Card */}
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] overflow-hidden divide-y divide-[var(--border-hairline)] text-[13px]">
                  <div className="flex items-center justify-between gap-4 px-5 py-3.5">
                    <span className="text-[var(--ink-secondary)]">作者</span>
                    <button
                      type="button"
                      onClick={() => openUrl(APP_AUTHOR_URL)}
                      className="inline-flex items-center gap-1 text-[var(--ink-primary)] hover:text-[var(--accent)] font-medium transition-colors cursor-pointer"
                    >
                      <span>{APP_AUTHOR}</span>
                      <ExternalLink className="w-3.5 h-3.5 opacity-65" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-4 px-5 py-3.5">
                    <span className="text-[var(--ink-secondary)]">代码仓库</span>
                    <button
                      type="button"
                      onClick={() => openUrl(GITHUB_REPO_URL)}
                      className="inline-flex items-center gap-1 text-[var(--ink-primary)] hover:text-[var(--accent)] font-mono text-[12.5px] transition-colors cursor-pointer"
                    >
                      <span>github.com/Cliccker/Linery</span>
                      <ExternalLink className="w-3.5 h-3.5 opacity-65" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-4 px-5 py-3.5">
                    <div>
                      <div className="text-[var(--ink-secondary)]">开源协议</div>
                      <div className="text-[11.5px] text-[var(--ink-secondary)] mt-0.5">
                        Copyright (c) 2026 Linery Contributors
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openUrl(APP_LICENSE_URL)}
                      className="inline-flex items-center gap-1 text-[var(--ink-primary)] hover:text-[var(--accent)] font-medium transition-colors cursor-pointer shrink-0"
                    >
                      <span>{APP_LICENSE}</span>
                      <ExternalLink className="w-3.5 h-3.5 opacity-65" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Plugin Disable Data Cleanup Confirmation Dialog */}
      <dialog
        ref={disableDialogRef}
        {...({ closedby: 'any' } as Record<string, string>)}
        aria-labelledby="disable-plugin-dialog-title"
        onClose={() => setPendingDisable(null)}
        className="ln-dialog !max-w-[min(430px,92vw)]"
      >
        {pendingDisable && (
          <div className="p-5 space-y-4">
            <div className="space-y-1.5">
              <h2
                id="disable-plugin-dialog-title"
                className="text-[15px] font-semibold text-[var(--ink-primary)]"
              >
                停用「{pendingDisable.plugin.name}」
              </h2>
              <p className="text-[12.5px] text-[var(--ink-secondary)] leading-relaxed">
                该插件在本地保存了数据（{pendingDisable.info.summary}）。停用插件默认保留这些数据，下次启用后可直接继续使用。
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <Button variant="ghost" size="sm" onClick={() => setPendingDisable(null)}>
                取消
              </Button>
              <Button
                variant="danger-outline"
                size="sm"
                onClick={() => handleConfirmDisable(true)}
              >
                清理数据并停用
              </Button>
              <Button
                variant="primary"
                size="sm"
                autoFocus
                onClick={() => handleConfirmDisable(false)}
              >
                保留数据并停用
              </Button>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}
