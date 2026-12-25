import { Suspense, useCallback, useEffect, useId, useRef, useState } from 'react';
import { confirm } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  ArrowLeft,
  Check,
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
  X,
} from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import { api, extractErrorMessage } from '../../lib/tauri';
import { SKIN_DEFINITIONS, SKIN_SETTING_KEY, type SkinId } from '../../lib/skins';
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
import { Button, IconButton, SegmentedControl, Switch, type SegmentedOption } from '../ui';
import type { AppPreferences, FontPreset, PandocEnvInfo, SettingsTab, ThemePreference } from '../../types';

const NAV_ITEMS: { id: SettingsTab; label: string; icon: typeof Palette }[] = [
  { id: 'general', label: '外观与编辑', icon: Palette },
  { id: 'export', label: 'Pandoc 导出', icon: Download },
  { id: 'plugins', label: '插件', icon: Puzzle },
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
  { keys: 'Ctrl / Cmd + ,', desc: '打开设置' },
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
  const skin = useAppStore((s) => s.skin);
  const theme = useAppStore((s) => s.theme);
  const fontPreset = useAppStore((s) => s.fontPreset);
  const preferences = useAppStore((s) => s.preferences);
  const enabledPlugins = useAppStore((s) => s.enabledPlugins);
  const updaterEnv = useAppStore((s) => s.updaterEnv);

  const setOpen = useAppStore((s) => s.setSettingsModalOpen);
  const setTab = useAppStore((s) => s.setSettingsTab);
  const setSkin = useAppStore((s) => s.setSkin);
  const setTheme = useAppStore((s) => s.setTheme);
  const setFontPreset = useAppStore((s) => s.setFontPreset);
  const setPreferences = useAppStore((s) => s.setPreferences);
  const setPluginEnabled = useAppStore((s) => s.setPluginEnabled);
  const startTypographyAdjust = useAppStore((s) => s.startTypographyAdjust);
  const showToast = useAppStore((s) => s.showToast);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const disableDialogRef = useRef<HTMLDialogElement | null>(null);
  const skinOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lastDetectedPandocPathRef = useRef<string | null>(null);
  const defaultModeId = useId();
  const autoSaveDelayId = useId();
  const pluginDataLoadedRef = useRef(false);
  const [pandocEnv, setPandocEnv] = useState<PandocEnvInfo | null>(null);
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

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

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
      setSelectedPluginId(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open || tab !== 'export') return;
    const targetPath = preferences.pandocPath.trim();
    if (lastDetectedPandocPathRef.current === targetPath) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .detectPandoc(targetPath || null)
        .then((info) => {
          if (cancelled) return;
          lastDetectedPandocPathRef.current = targetPath;
          setPandocEnv(info);
        })
        .catch(() => {});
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

  const handleSelectSkin = (nextSkin: SkinId) => {
    setSkin(nextSkin);
    api.setSetting(SKIN_SETTING_KEY, nextSkin).catch(() => {});
  };

  const applyPluginToggle = (plugin: LineryPlugin, next: boolean) => {
    if (!next) {
      plugin.onDisable?.();
    }
    setPluginEnabled(plugin.id, next);
    api.setSetting(`plugin.${plugin.id}.enabled`, String(next)).catch(() => {});
    showToast(`${next ? '已启用' : '已关闭'}插件：${plugin.name}`, 'info');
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
        showToast(msg || `已关闭「${plugin.name}」并清理本地数据`, 'info');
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

  return (
    <>
      <dialog
        ref={dialogRef}
        {...({ closedby: 'any' } as Record<string, string>)}
        aria-labelledby="settings-modal-title"
        onClose={() => setOpen(false)}
        className="ln-dialog !max-w-[min(740px,94vw)] !h-[min(560px,86vh)]"
      >
        {/* Top Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-hairline)] shrink-0">
          <h1
            id="settings-modal-title"
            className="text-[15px] font-semibold text-[var(--ink-primary)]"
          >
            设置
          </h1>
          <IconButton
            tone="danger"
            onClick={() => setOpen(false)}
            aria-label="关闭设置"
            className="p-1.5"
          >
            <X className="w-4 h-4" />
          </IconButton>
        </div>

        {/* Body: Left Nav + Right Panel */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          <nav
            aria-label="设置分类"
            className="w-[168px] shrink-0 border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-2 flex flex-col gap-0.5 select-none"
          >
            {NAV_ITEMS.map((item) => {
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
                  className={`flex items-center gap-2 px-2.5 py-2 rounded-[var(--radius-md)] text-[13px] text-left transition-colors cursor-pointer ${
                    active
                      ? 'ln-tree-item-active'
                      : 'border border-transparent text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? 'text-[var(--icon-active)]' : 'text-[var(--ink-muted)]'
                    }`}
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="ln-scroll flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-5 text-[13px]">
            {tab === 'general' && (
              <>
                <section className="flex flex-col gap-3.5">
                  <h2 className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                    界面外观
                  </h2>

                  <div className="flex flex-col gap-2">
                    <div>
                      <div className="text-[var(--ink-primary)]">界面皮肤</div>
                      <div className="text-[11.5px] text-[var(--ink-secondary)]">
                        每套皮肤均适配浅色与深色模式，可在顶栏「视图」菜单随时切换
                      </div>
                    </div>

                    <div
                      role="radiogroup"
                      aria-label="界面皮肤"
                      className="grid grid-cols-3 gap-2.5"
                    >
                      {SKIN_DEFINITIONS.map((def, idx) => {
                        const selected = skin === def.id;
                        const ld = (l: string, d: string) => `light-dark(${l}, ${d})`;
                        const pL = def.preview.light;
                        const pD = def.preview.dark;
                        return (
                          <button
                            key={def.id}
                            ref={(el) => {
                              skinOptionRefs.current[idx] = el;
                            }}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            tabIndex={selected ? 0 : -1}
                            data-selected={selected ? 'true' : 'false'}
                            onClick={() => handleSelectSkin(def.id)}
                            onKeyDown={(e) => {
                              let nextIdx: number | null = null;
                              if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                                nextIdx = (idx + 1) % SKIN_DEFINITIONS.length;
                              } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                                nextIdx =
                                  (idx - 1 + SKIN_DEFINITIONS.length) % SKIN_DEFINITIONS.length;
                              } else if (e.key === 'Home') {
                                nextIdx = 0;
                              } else if (e.key === 'End') {
                                nextIdx = SKIN_DEFINITIONS.length - 1;
                              }
                              if (nextIdx === null) return;
                              e.preventDefault();
                              const nextSkin = SKIN_DEFINITIONS[nextIdx];
                              if (!nextSkin) return;
                              handleSelectSkin(nextSkin.id);
                              skinOptionRefs.current[nextIdx]?.focus();
                            }}
                            className="ln-card-interactive p-2 text-left flex flex-col gap-2 cursor-pointer"
                          >
                            {/* Miniature Live Light/Dark Preview */}
                            <div
                              aria-hidden="true"
                              style={{
                                background: ld(pL.shell, pD.shell),
                                borderColor: ld(pL.border, pD.border),
                                borderRadius: def.sharpCorners ? '2px' : '6px',
                              }}
                              className="w-full h-[66px] border overflow-hidden flex flex-col"
                            >
                              {/* Mini Topbar */}
                              <div
                                style={{
                                  background: def.insetCanvas
                                    ? ld(pL.sidebar, pD.sidebar)
                                    : ld(pL.canvas, pD.canvas),
                                  borderBottomColor: def.insetCanvas
                                    ? 'transparent'
                                    : ld(pL.border, pD.border),
                                }}
                                className="h-[12px] px-1.5 flex items-center justify-between border-b shrink-0"
                              >
                                <div className="flex items-center gap-1">
                                  <span
                                    style={{ background: ld(pL.inkMuted, pD.inkMuted) }}
                                    className="w-2.5 h-1 rounded-full opacity-60"
                                  />
                                  <span
                                    style={{ background: ld(pL.inkMuted, pD.inkMuted) }}
                                    className="w-2.5 h-1 rounded-full opacity-40"
                                  />
                                </div>
                                <span
                                  style={{ background: ld(pL.accent, pD.accent) }}
                                  className="w-1.5 h-1.5 rounded-full"
                                />
                              </div>

                              {/* Mini Body */}
                              <div className="flex-1 min-h-0 flex">
                                <div
                                  style={{
                                    background: ld(pL.sidebar, pD.sidebar),
                                    borderRightColor: def.insetCanvas
                                      ? 'transparent'
                                      : ld(pL.border, pD.border),
                                  }}
                                  className="w-[30%] border-r p-1 flex flex-col gap-1"
                                >
                                  <div
                                    style={{
                                      background: ld(pL.activeBg, pD.activeBg),
                                      borderRadius: def.sharpCorners ? '1px' : '3px',
                                    }}
                                    className="h-2 w-full flex items-center px-0.5"
                                  >
                                    <span
                                      style={{ background: ld(pL.activeInk, pD.activeInk) }}
                                      className="w-3/4 h-[2px] opacity-85"
                                    />
                                  </div>
                                  <span
                                    style={{ background: ld(pL.inkMuted, pD.inkMuted) }}
                                    className="w-4/5 h-[2px] opacity-45"
                                  />
                                  <span
                                    style={{ background: ld(pL.inkMuted, pD.inkMuted) }}
                                    className="w-3/5 h-[2px] opacity-35"
                                  />
                                </div>

                                <div
                                  className="flex-1 min-w-0 flex"
                                  style={{ padding: def.insetCanvas ? '3px' : '0px' }}
                                >
                                  <div
                                    style={{
                                      background: ld(pL.canvas, pD.canvas),
                                      borderColor: def.insetCanvas
                                        ? ld(pL.border, pD.border)
                                        : 'transparent',
                                      borderRadius: def.insetCanvas ? '4px' : '0px',
                                    }}
                                    className={`flex-1 min-w-0 p-1.5 flex flex-col justify-center gap-1 ${
                                      def.insetCanvas ? 'border' : ''
                                    }`}
                                  >
                                    <div
                                      style={{
                                        borderBottomColor: def.doubleRule
                                          ? ld(pL.border, pD.border)
                                          : 'transparent',
                                      }}
                                      className={def.doubleRule ? 'pb-0.5 border-b-2 border-double' : ''}
                                    >
                                      <div
                                        style={{ background: ld(pL.ink, pD.ink) }}
                                        className="w-3/5 h-[3.5px] rounded-[1px]"
                                      />
                                    </div>
                                    <div
                                      style={{
                                        borderLeftColor: ld(pL.accent, pD.accent),
                                      }}
                                      className="pl-1 border-l-2 flex flex-col gap-0.5"
                                    >
                                      <span
                                        style={{ background: ld(pL.inkMuted, pD.inkMuted) }}
                                        className="w-4/5 h-[2px] opacity-65"
                                      />
                                      <span
                                        style={{ background: ld(pL.inkMuted, pD.inkMuted) }}
                                        className="w-2/3 h-[2px] opacity-45"
                                      />
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </div>

                            <div className="min-w-0">
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[12.5px] font-semibold text-[var(--ink-primary)] truncate">
                                  {def.name}
                                </span>
                                {selected && (
                                  <Check
                                    className="w-3.5 h-3.5 text-[var(--accent)] shrink-0"
                                    aria-hidden="true"
                                  />
                                )}
                              </div>
                              <div className="text-[11px] text-[var(--ink-secondary)] leading-snug mt-0.5 line-clamp-2">
                                {def.tagline}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-4 pt-1">
                    <div>
                      <div className="text-[var(--ink-primary)]">主题色彩</div>
                      <div className="text-[11.5px] text-[var(--ink-secondary)]">
                        默认跟随系统切换浅色与深色模式
                      </div>
                    </div>
                    <SegmentedControl
                      value={theme}
                      onChange={setTheme}
                      options={THEME_OPTIONS}
                      ariaLabel="主题色彩"
                      itemClassName="px-2.5 py-1"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 pt-1">
                    <div>
                      <div className="text-[var(--ink-primary)]">正文阅读字体</div>
                      <div className="text-[11.5px] text-[var(--ink-secondary)]">
                        适用于实时渲染模式的正文排版
                      </div>
                    </div>
                    <SegmentedControl
                      value={fontPreset}
                      onChange={setFontPreset}
                      options={FONT_OPTIONS}
                      ariaLabel="正文阅读字体"
                      itemClassName="px-3 py-1"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 pt-1">
                    <div>
                      <div className="text-[var(--ink-primary)]">行距与页宽</div>
                      <div className="text-[11.5px] text-[var(--ink-secondary)]">
                        调节时隐藏此窗口，直接在当前文档实时预览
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
                </section>

                <hr className="border-[var(--border-hairline)]" />

                <section className="flex flex-col gap-3">
                  <h2 className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                    编辑器与保存
                  </h2>

                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <label htmlFor={defaultModeId} className="text-[var(--ink-primary)] block">
                        默认启动编辑模式
                      </label>
                      <div className="text-[11.5px] text-[var(--ink-secondary)]">
                        写作中可随时按 Ctrl + / 切换
                      </div>
                    </div>
                    <select
                      id={defaultModeId}
                      value={preferences.defaultMode}
                      onChange={(e) =>
                        updatePref('defaultMode', e.target.value as 'wysiwyg' | 'source')
                      }
                      className="ln-select px-2.5 py-1.5 text-[12.5px]"
                    >
                      <option value="wysiwyg">实时渲染模式</option>
                      <option value="source">纯源码模式</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[var(--ink-primary)]">自动保存</div>
                      <div className="text-[11.5px] text-[var(--ink-secondary)]">
                        停止输入后自动保存，遇到外部修改冲突时自动暂停
                      </div>
                    </div>
                    <Switch
                      checked={preferences.autoSaveEnabled}
                      onChange={(checked) => updatePref('autoSaveEnabled', checked)}
                      ariaLabel="自动保存"
                    />
                  </div>

                  {preferences.autoSaveEnabled && (
                    <div className="flex items-center justify-between gap-4">
                      <label
                        htmlFor={autoSaveDelayId}
                        className="text-[var(--ink-secondary)] text-[12.5px]"
                      >
                        自动保存延迟
                      </label>
                      <select
                        id={autoSaveDelayId}
                        value={preferences.autoSaveDelayMs}
                        onChange={(e) => updatePref('autoSaveDelayMs', Number(e.target.value))}
                        className="ln-select px-2.5 py-1.5 text-[12.5px] tabular-nums"
                      >
                        <option value={800}>0.8 秒</option>
                        <option value={1200}>1.2 秒（推荐）</option>
                        <option value={3000}>3 秒</option>
                        <option value={5000}>5 秒</option>
                      </select>
                    </div>
                  )}
                </section>
              </>
            )}

            {tab === 'export' && (
              <section className="flex flex-col gap-3.5">
                <div>
                  <h2 className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                    Pandoc 导出默认配置
                  </h2>
                  <p className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
                    {pandocEnv?.available
                      ? `已就绪：${pandocEnv.version ?? 'Pandoc'}${
                          pandocEnv.pdfEngines.length > 0
                            ? ` · PDF 引擎：${pandocEnv.pdfEngines.join(', ')}`
                            : ' · 未检测到本地 PDF 引擎'
                        }`
                      : '未检测到 Pandoc，请在下方指定程序路径'}
                  </p>
                </div>

                <label className="flex flex-col gap-1">
                  <span className="text-[12px] text-[var(--ink-secondary)]">
                    Pandoc 程序路径（留空则自动查找）
                  </span>
                  <input
                    value={preferences.pandocPath}
                    onChange={(e) => updatePref('pandocPath', e.target.value)}
                    placeholder="pandoc"
                    className="ln-input px-2.5 py-1.5 text-[12.5px]"
                  />
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="text-[12px] text-[var(--ink-secondary)]">默认导出格式</span>
                    <select
                      value={preferences.pandocDefaultFormat}
                      onChange={(e) => updatePref('pandocDefaultFormat', e.target.value)}
                      className="ln-select px-2.5 py-1.5 text-[12.5px]"
                    >
                      <option value="docx">Word (.docx)</option>
                      <option value="html">独立 HTML (.html)</option>
                      <option value="pdf">PDF (.pdf)</option>
                      <option value="epub">EPUB (.epub)</option>
                      <option value="latex">LaTeX (.tex)</option>
                      <option value="rtf">RTF (.rtf)</option>
                    </select>
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-[12px] text-[var(--ink-secondary)]">默认 PDF 引擎</span>
                    <input
                      value={preferences.pandocDefaultPdfEngine}
                      onChange={(e) => updatePref('pandocDefaultPdfEngine', e.target.value)}
                      placeholder={pandocEnv?.pdfEngines[0] ?? '如 typst 或 xelatex'}
                      className="ln-input px-2.5 py-1.5 text-[12.5px]"
                    />
                  </label>
                </div>

                <label className="flex flex-col gap-1">
                  <span className="text-[12px] text-[var(--ink-secondary)]">
                    默认 Word 样式模板
                  </span>
                  <input
                    value={preferences.pandocDefaultReferenceDoc}
                    onChange={(e) => updatePref('pandocDefaultReferenceDoc', e.target.value)}
                    placeholder="可选：本地 .docx 模板路径"
                    className="ln-input px-2.5 py-1.5 text-[12.5px]"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[12px] text-[var(--ink-secondary)]">
                    自定义命令行参数
                  </span>
                  <input
                    value={preferences.pandocDefaultExtraArgs}
                    onChange={(e) => updatePref('pandocDefaultExtraArgs', e.target.value)}
                    placeholder="例如 --shift-heading-level-by=-1"
                    className="ln-input px-2.5 py-1.5 text-[12.5px]"
                  />
                </label>

                <div className="flex flex-col gap-2 pt-1">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={preferences.pandocDefaultToc}
                      onChange={(e) => updatePref('pandocDefaultToc', e.target.checked)}
                      className="accent-[var(--accent)]"
                    />
                    <span>导出时默认生成目录</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={preferences.pandocDefaultNumberSections}
                      onChange={(e) => updatePref('pandocDefaultNumberSections', e.target.checked)}
                      className="accent-[var(--accent)]"
                    />
                    <span>导出时默认章节编号</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={preferences.pandocDefaultEmbedPaperCss}
                      onChange={(e) => updatePref('pandocDefaultEmbedPaperCss', e.target.checked)}
                      className="accent-[var(--accent)]"
                    />
                    <span>导出 HTML 时默认内嵌纸墨阅读样式</span>
                  </label>
                </div>
              </section>
            )}

            {tab === 'plugins' && (() => {
              const selectedPlugin = selectedPluginId
                ? BUILTIN_PLUGINS.find((p) => p.id === selectedPluginId) ?? null
                : null;
              const enabledCount = BUILTIN_PLUGINS.filter(
                (p) => enabledPlugins[p.id] ?? p.defaultEnabled
              ).length;

              if (selectedPlugin) {
                const isEnabled =
                  enabledPlugins[selectedPlugin.id] ?? selectedPlugin.defaultEnabled;
                const SettingsSection = selectedPlugin.SettingsSection;
                const PluginIcon = selectedPlugin.Icon ?? Puzzle;
                const localInfo = pluginDataMap[selectedPlugin.id];
                const isClearing = clearingPluginId === selectedPlugin.id;

                return (
                  <section className="flex flex-col gap-3">
                    <div>
                      <Button
                        variant="ghost"
                        size="xs"
                        icon={<ArrowLeft className="w-3.5 h-3.5" />}
                        onClick={() => setSelectedPluginId(null)}
                        className="-ml-1.5"
                      >
                        返回插件列表
                      </Button>
                    </div>

                    <div className="rounded-[var(--radius-lg)] p-4 bg-[var(--bg-sidebar)] border border-[var(--border-hairline)]">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div
                            className={`w-9 h-9 rounded-[var(--radius-md)] border flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                              isEnabled
                                ? 'bg-[var(--accent-soft)] border-[var(--accent)]/25 text-[var(--accent)]'
                                : 'bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--ink-muted)]'
                            }`}
                          >
                            <PluginIcon className="w-4 h-4" aria-hidden="true" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h2 className="text-[14px] font-semibold text-[var(--ink-primary)]">
                                {selectedPlugin.name}
                              </h2>
                              <span className="ln-badge tabular-nums font-mono">
                                v{selectedPlugin.version}
                              </span>
                              {isEnabled && (
                                <span className="ln-badge !bg-[var(--sage-soft)] !border-[var(--sage-border)] !text-[var(--sage)]">
                                  已启用
                                </span>
                              )}
                            </div>
                            <p className="text-[12px] text-[var(--ink-secondary)] mt-1 leading-relaxed">
                              {selectedPlugin.description}
                            </p>
                          </div>
                        </div>

                        <Switch
                          checked={isEnabled}
                          onChange={(checked) => togglePlugin(selectedPlugin.id, checked)}
                          ariaLabel={`启用或停用 ${selectedPlugin.name}`}
                          className="mt-1 shrink-0"
                        />
                      </div>

                      {SettingsSection ? (
                        isEnabled ? (
                          <Suspense
                            fallback={
                              <div className="mt-3 pt-3 border-t border-[var(--border-hairline)] text-[12px] text-[var(--ink-secondary)]">
                                正在加载插件设置…
                              </div>
                            }
                          >
                            <SettingsSection />
                          </Suspense>
                        ) : (
                          <div className="mt-3 pt-3 border-t border-[var(--border-hairline)] text-[12px] text-[var(--ink-secondary)]">
                            启用右上角开关后，即可配置该插件的详细选项。
                          </div>
                        )
                      ) : null}
                    </div>

                    {selectedPlugin.getLocalDataInfo && (
                      <div className="rounded-[var(--radius-lg)] px-4 py-3 bg-[var(--bg-sidebar)] border border-[var(--border-hairline)] flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-medium text-[var(--ink-primary)] flex items-center gap-1.5">
                            <HardDrive className="w-3.5 h-3.5 text-[var(--ink-secondary)]" />
                            <span>本地数据占用</span>
                          </div>
                          <div className="text-[11.5px] text-[var(--ink-secondary)] mt-0.5 tabular-nums">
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
                  </section>
                );
              }

              return (
                <section className="flex flex-col gap-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                          已安装插件
                        </h2>
                        <span className="ln-badge tabular-nums">
                          已启用 {enabledCount} / {BUILTIN_PLUGINS.length}
                        </span>
                      </div>
                      <p className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
                        按需开启扩展能力，点击插件条目可进入独立设置页。
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2">
                    {BUILTIN_PLUGINS.map((plugin) => {
                      const isEnabled = enabledPlugins[plugin.id] ?? plugin.defaultEnabled;
                      const PluginIcon = plugin.Icon ?? Puzzle;
                      return (
                        <div
                          key={plugin.id}
                          className="rounded-[var(--radius-lg)] px-3.5 py-3 bg-[var(--bg-sidebar)] border border-[var(--border-hairline)] hover:border-[var(--border-strong)] transition-colors flex items-center justify-between gap-3"
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedPluginId(plugin.id)}
                            className="flex-1 min-w-0 flex items-center gap-3 text-left cursor-pointer rounded-[var(--radius-md)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                          >
                            <div
                              className={`w-9 h-9 rounded-[var(--radius-md)] border flex items-center justify-center shrink-0 transition-colors ${
                                isEnabled
                                  ? 'bg-[var(--accent-soft)] border-[var(--accent)]/25 text-[var(--accent)]'
                                  : 'bg-[var(--bg-canvas)] border-[var(--border-hairline)] text-[var(--ink-muted)]'
                              }`}
                            >
                              <PluginIcon className="w-4 h-4" aria-hidden="true" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="text-[13.5px] font-semibold text-[var(--ink-primary)] truncate">
                                  {plugin.name}
                                </span>
                                <span className="ln-badge tabular-nums font-mono shrink-0">
                                  v{plugin.version}
                                </span>
                              </div>
                              <p className="text-[12px] text-[var(--ink-secondary)] mt-0.5 line-clamp-1">
                                {plugin.description}
                              </p>
                            </div>
                          </button>

                          <div className="flex items-center gap-2 shrink-0">
                            <IconButton
                              onClick={() => setSelectedPluginId(plugin.id)}
                              title={`${plugin.name}设置`}
                              aria-label={`打开 ${plugin.name} 设置`}
                              className="w-7 h-7 text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                            >
                              <ChevronRight className="w-4 h-4" aria-hidden="true" />
                            </IconButton>
                            <Switch
                              checked={isEnabled}
                              onChange={(checked) => togglePlugin(plugin.id, checked)}
                              ariaLabel={`启用或停用 ${plugin.name}`}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })()}

            {tab === 'shortcuts' && (
              <section className="flex flex-col gap-3">
                <div>
                  <h2 className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                    快捷键
                  </h2>
                  <p className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
                    常用编辑与窗口操作快捷键一览。
                  </p>
                </div>
                <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] overflow-hidden">
                  {[
                    ...SHORTCUTS,
                    ...getEnabledPlugins(enabledPlugins).flatMap((p) => p.shortcuts ?? []),
                  ].map((row, idx) => (
                    <div
                      key={`${row.keys}-${row.desc}`}
                      className={`flex items-center justify-between px-3 py-2 text-[12.5px] ${
                        idx % 2 === 0 ? 'bg-[var(--bg-canvas)]' : 'bg-[var(--bg-sidebar)]'
                      }`}
                    >
                      <span className="text-[var(--ink-secondary)]">{row.desc}</span>
                      <kbd className="px-2 py-0.5 rounded-[var(--radius-xs)] bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-[11.5px] font-mono text-[var(--ink-primary)]">
                        {row.keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {tab === 'about' && (
              <section className="flex flex-col gap-4">
                <div>
                  <h2 className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                    关于 {APP_NAME}
                  </h2>
                  <p className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
                    轻盈的创意写作工具，让界面退居文字之后。
                  </p>
                </div>

                {/* Version & Updates Card */}
                <div className="rounded-[var(--radius-lg)] p-4 bg-[var(--bg-sidebar)] border border-[var(--border-hairline)] flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[14px] font-semibold text-[var(--ink-primary)]">
                          {APP_NAME}
                        </span>
                        <span className="ln-badge tabular-nums font-mono">
                          v{APP_VERSION}
                        </span>
                        {updaterEnv?.isPortable && (
                          <span className="ln-badge">便携版</span>
                        )}
                      </div>
                      <p className="text-[11.5px] text-[var(--ink-secondary)] mt-0.5">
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

                  <div className="border-t border-[var(--border-hairline)] pt-2.5 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-[12.5px] text-[var(--ink-primary)]">
                        启动时自动检查更新
                      </div>
                      <div className="text-[11.5px] text-[var(--ink-secondary)]">
                        发现新版本时启动弹出提示，关闭后仍可随时手动检查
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
                <div className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] overflow-hidden divide-y divide-[var(--border-hairline)] text-[12.5px]">
                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <span className="text-[var(--ink-secondary)]">作者</span>
                    <button
                      type="button"
                      onClick={() => openUrl(APP_AUTHOR_URL)}
                      className="inline-flex items-center gap-1 text-[var(--ink-primary)] hover:text-[var(--accent)] font-medium transition-colors cursor-pointer"
                    >
                      <span>{APP_AUTHOR}</span>
                      <ExternalLink className="w-3 h-3 opacity-65" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <span className="text-[var(--ink-secondary)]">代码仓库</span>
                    <button
                      type="button"
                      onClick={() => openUrl(GITHUB_REPO_URL)}
                      className="inline-flex items-center gap-1 text-[var(--ink-primary)] hover:text-[var(--accent)] font-mono text-[12px] transition-colors cursor-pointer"
                    >
                      <span>github.com/Cliccker/Linery</span>
                      <ExternalLink className="w-3 h-3 opacity-65" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-4 px-4 py-3">
                    <div>
                      <div className="text-[var(--ink-secondary)]">开源协议</div>
                      <div className="text-[11px] text-[var(--ink-secondary)] mt-0.5">
                        Copyright (c) 2026 Linery Contributors
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openUrl(APP_LICENSE_URL)}
                      className="inline-flex items-center gap-1 text-[var(--ink-primary)] hover:text-[var(--accent)] font-medium transition-colors cursor-pointer shrink-0"
                    >
                      <span>{APP_LICENSE}</span>
                      <ExternalLink className="w-3 h-3 opacity-65" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </section>
            )}
          </div>
        </div>
      </dialog>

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
                关闭「{pendingDisable.plugin.name}」
              </h2>
              <p className="text-[12.5px] text-[var(--ink-secondary)] leading-relaxed">
                该插件在本地保存了数据（{pendingDisable.info.summary}）。关闭插件默认保留这些数据，下次启用后可直接继续使用。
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
                清理数据并关闭
              </Button>
              <Button
                variant="primary"
                size="sm"
                autoFocus
                onClick={() => handleConfirmDisable(false)}
              >
                保留数据并关闭
              </Button>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}
