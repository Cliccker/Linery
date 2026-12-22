import { useCallback, useEffect, useRef, useState } from 'react';
import { confirm } from '@tauri-apps/plugin-dialog';
import {
  Download,
  HardDrive,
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
import { BUILTIN_PLUGINS } from '../../plugins/registry';
import type { LineryPlugin, PluginLocalDataInfo } from '../../plugins/types';
import { APP_NAME, APP_VERSION } from '../../lib/appInfo';
import type { AppPreferences, PandocEnvInfo, SettingsTab, ThemePreference } from '../../types';

const NAV_ITEMS: { id: SettingsTab; label: string; icon: typeof Palette }[] = [
  { id: 'general', label: '外观与编辑', icon: Palette },
  { id: 'export', label: 'Pandoc 导出', icon: Download },
  { id: 'plugins', label: '插件', icon: Puzzle },
  { id: 'shortcuts', label: '快捷键与关于', icon: Keyboard },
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
  { keys: 'Ctrl / Cmd + Shift + F', desc: '切换 flomo 侧栏（启用插件时）' },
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

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const disableDialogRef = useRef<HTMLDialogElement | null>(null);
  const lastDetectedPandocPathRef = useRef<string | null>(null);
  const pluginDataLoadedRef = useRef(false);
  const [pandocEnv, setPandocEnv] = useState<PandocEnvInfo | null>(null);
  const [pluginDataMap, setPluginDataMap] = useState<Record<string, PluginLocalDataInfo>>({});
  const [pluginDataLoading, setPluginDataLoading] = useState(false);
  const [clearingPluginId, setClearingPluginId] = useState<string | null>(null);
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

  const applyPluginToggle = (plugin: LineryPlugin, next: boolean) => {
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
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="关闭设置"
          className="p-1.5 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
        >
          <X className="w-4 h-4" />
        </button>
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
                onClick={() => setTab(item.id)}
                className={`flex items-center gap-2 px-2.5 py-2 rounded-lg text-[13px] text-left transition-colors ${
                  active
                    ? 'bg-[var(--bg-active)] text-[var(--ink-primary)] font-medium'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[var(--accent)]' : 'text-[var(--ink-muted)]'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="ln-scroll flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-5 text-[13px]">
          {tab === 'general' && (
            <>
              <section className="flex flex-col gap-2.5">
                <h2 className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                  纸墨外观
                </h2>

                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-[var(--ink-primary)]">主题色彩</div>
                    <div className="text-[11.5px] text-[var(--ink-secondary)]">
                      默认跟随系统切换浅色与深色纸墨主题
                    </div>
                  </div>
                  <div className="flex items-center p-0.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-hairline)]">
                    {(
                      [
                        { id: 'system', label: '跟随系统', Icon: Monitor },
                        { id: 'light', label: '浅色', Icon: Sun },
                        { id: 'dark', label: '深色', Icon: Moon },
                      ] as { id: ThemePreference; label: string; Icon: typeof Sun }[]
                    ).map(({ id, label, Icon }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setTheme(id)}
                        className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[12px] transition-colors ${
                          theme === id
                            ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] font-medium shadow-xs'
                            : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4 pt-1">
                  <div>
                    <div className="text-[var(--ink-primary)]">正文阅读字体</div>
                    <div className="text-[11.5px] text-[var(--ink-secondary)]">
                      适用于实时渲染模式的正文排版
                    </div>
                  </div>
                  <div className="flex items-center p-0.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-hairline)]">
                    <button
                      type="button"
                      onClick={() => setFontPreset('serif')}
                      className={`px-3 py-1 rounded-md text-[12px] ${
                        fontPreset === 'serif'
                          ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] font-medium shadow-xs'
                          : 'text-[var(--ink-secondary)]'
                      }`}
                    >
                      衬线体
                    </button>
                    <button
                      type="button"
                      onClick={() => setFontPreset('sans')}
                      className={`px-3 py-1 rounded-md text-[12px] ${
                        fontPreset === 'sans'
                          ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] font-medium shadow-xs'
                          : 'text-[var(--ink-secondary)]'
                      }`}
                    >
                      无衬线体
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4 pt-1">
                  <div>
                    <div className="text-[var(--ink-primary)]">行距与页宽</div>
                    <div className="text-[11.5px] text-[var(--ink-secondary)]">
                      调节时隐藏此窗口，直接在当前文档实时预览
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11.5px] text-[var(--ink-secondary)] tabular-nums px-2 py-1 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-hairline)]">
                      {preferences.editorLineHeight.toFixed(2)} · {preferences.editorPageWidth}px
                    </span>
                    <button
                      type="button"
                      onClick={startTypographyAdjust}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] font-medium bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span>调节行距与页宽</span>
                    </button>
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
                    <div className="text-[var(--ink-primary)]">默认启动编辑模式</div>
                    <div className="text-[11.5px] text-[var(--ink-secondary)]">
                      写作中可随时按 Ctrl + / 切换
                    </div>
                  </div>
                  <select
                    value={preferences.defaultMode}
                    onChange={(e) =>
                      updatePref('defaultMode', e.target.value as 'wysiwyg' | 'source')
                    }
                    className="px-2.5 py-1.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12.5px]"
                  >
                    <option value="wysiwyg">实时渲染模式</option>
                    <option value="source">纯源码模式</option>
                  </select>
                </div>

                <label className="flex items-center justify-between gap-4 cursor-pointer">
                  <div>
                    <div className="text-[var(--ink-primary)]">自动保存</div>
                    <div className="text-[11.5px] text-[var(--ink-secondary)]">
                      停止输入后自动保存，遇到外部修改冲突时自动暂停
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={preferences.autoSaveEnabled}
                    onChange={(e) => updatePref('autoSaveEnabled', e.target.checked)}
                    className="w-4 h-4 accent-[var(--accent)]"
                  />
                </label>

                {preferences.autoSaveEnabled && (
                  <div className="flex items-center justify-between gap-4">
                    <div className="text-[var(--ink-secondary)] text-[12.5px]">
                      自动保存延迟
                    </div>
                    <select
                      value={preferences.autoSaveDelayMs}
                      onChange={(e) => updatePref('autoSaveDelayMs', Number(e.target.value))}
                      className="px-2.5 py-1 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12.5px] tabular-nums"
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
                  className="px-2.5 py-1.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12.5px]"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1">
                  <span className="text-[12px] text-[var(--ink-secondary)]">默认导出格式</span>
                  <select
                    value={preferences.pandocDefaultFormat}
                    onChange={(e) => updatePref('pandocDefaultFormat', e.target.value)}
                    className="px-2.5 py-1.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12.5px]"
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
                    className="px-2.5 py-1.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12.5px]"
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
                  className="px-2.5 py-1.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12.5px]"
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
                  className="px-2.5 py-1.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12.5px]"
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

          {tab === 'plugins' && (
            <section className="flex flex-col gap-3">
              <div>
                <h2 className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                  已安装插件
                </h2>
                <p className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
                  按需启用扩展功能，停用后将隐藏对应入口。
                </p>
              </div>

              {BUILTIN_PLUGINS.map((plugin) => {
                const isEnabled = enabledPlugins[plugin.id] ?? plugin.defaultEnabled;
                const SettingsSection = plugin.SettingsSection;
                return (
                  <div
                    key={plugin.id}
                    className="rounded-xl p-4 bg-[var(--bg-sidebar)] border border-[var(--border-hairline)]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[14px] font-semibold text-[var(--ink-primary)]">
                            {plugin.name}
                          </span>
                          <span className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--ink-muted)] tabular-nums">
                            v{plugin.version}
                          </span>
                        </div>
                        <p className="text-[12px] text-[var(--ink-secondary)] mt-1 leading-relaxed">
                          {plugin.description}
                        </p>
                      </div>

                      <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
                        <input
                          type="checkbox"
                          checked={isEnabled}
                          onChange={(e) => togglePlugin(plugin.id, e.target.checked)}
                          aria-label={`启用或停用 ${plugin.name}`}
                          className="sr-only peer"
                        />
                        <div className="w-9 h-5 rounded-full bg-[var(--border-strong)] peer-checked:bg-[var(--accent)] transition-colors after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:w-4 after:h-4 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-4" />
                      </label>
                    </div>

                    {isEnabled && SettingsSection && <SettingsSection />}
                  </div>
                );
              })}

              {/* Unified Plugin Local Data Management */}
              <div className="rounded-xl p-4 bg-[var(--bg-sidebar)] border border-[var(--border-hairline)] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-[13px] font-semibold text-[var(--ink-primary)] flex items-center gap-1.5">
                      <HardDrive className="w-3.5 h-3.5 text-[var(--ink-secondary)]" />
                      <span>插件本地数据</span>
                    </h3>
                    <p className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
                      集中查看并清理各插件下载或导入到本地的数据。
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={pluginDataLoading}
                    onClick={() => refreshPluginData()}
                    className="shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-md text-[11.5px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)] disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${pluginDataLoading ? 'animate-spin' : ''}`} />
                    <span>刷新</span>
                  </button>
                </div>

                <div className="divide-y divide-[var(--border-hairline)] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] overflow-hidden">
                  {BUILTIN_PLUGINS.filter((p) => Boolean(p.getLocalDataInfo)).map((plugin) => {
                    const info = pluginDataMap[plugin.id];
                    const isClearing = clearingPluginId === plugin.id;
                    return (
                      <div
                        key={plugin.id}
                        className="flex items-center justify-between gap-3 px-3 py-2.5 text-[12px]"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-[var(--ink-primary)]">
                            {plugin.name}
                          </div>
                          <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5 tabular-nums">
                            {info ? info.summary : '正在读取…'}
                          </div>
                        </div>
                        {plugin.clearLocalData && (
                          <button
                            type="button"
                            disabled={!info?.hasData || isClearing}
                            onClick={() => handleClearPluginData(plugin)}
                            className="shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-md text-[11.5px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] text-[var(--danger)] disabled:opacity-40"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>{isClearing ? '清理中…' : '清理数据'}</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {tab === 'shortcuts' && (
            <section className="flex flex-col gap-4">
              <div>
                <h2 className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                  快捷键
                </h2>
                <div className="mt-2 rounded-lg border border-[var(--border-hairline)] overflow-hidden">
                  {SHORTCUTS.map((row, idx) => (
                    <div
                      key={row.keys}
                      className={`flex items-center justify-between px-3 py-2 text-[12.5px] ${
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
              </div>

              <div className="rounded-xl p-3.5 bg-[var(--bg-sidebar)] border border-[var(--border-hairline)] flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold text-[var(--ink-primary)]">
                        {APP_NAME}
                      </span>
                      <span className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--ink-secondary)] tabular-nums font-mono">
                        v{APP_VERSION}
                      </span>
                      {updaterEnv?.isPortable && (
                        <span className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--ink-secondary)]">
                          便携版
                        </span>
                      )}
                    </div>
                    <p className="text-[11.5px] text-[var(--ink-secondary)] mt-0.5">
                      轻盈的创意写作工具
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onCheckUpdates();
                    }}
                    className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium bg-[var(--bg-elevated)] border border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] text-[var(--accent)] transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>检查更新</span>
                  </button>
                </div>

                <div className="border-t border-[var(--border-hairline)] pt-2.5">
                  <label className="flex items-center justify-between gap-4 cursor-pointer">
                    <div>
                      <div className="text-[12.5px] text-[var(--ink-primary)]">
                        启动时自动检查更新
                      </div>
                      <div className="text-[11.5px] text-[var(--ink-secondary)]">
                        发现新版本时启动弹出提示，关闭后仍可随时手动检查
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={preferences.autoCheckUpdate}
                      onChange={(e) => updatePref('autoCheckUpdate', e.target.checked)}
                      className="w-4 h-4 accent-[var(--accent)] shrink-0"
                    />
                  </label>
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
      onClick={(e) => {
        if (e.target === disableDialogRef.current) setPendingDisable(null);
      }}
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
            <button
              type="button"
              onClick={() => setPendingDisable(null)}
              className="px-3 py-1.5 rounded-md text-[12px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)]"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => handleConfirmDisable(true)}
              className="px-3 py-1.5 rounded-md text-[12px] border border-[var(--danger)]/45 bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] text-[var(--danger)]"
            >
              清理数据并关闭
            </button>
            <button
              type="button"
              autoFocus
              onClick={() => handleConfirmDisable(false)}
              className="px-3.5 py-1.5 rounded-md text-[12px] font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white"
            >
              保留数据并关闭
            </button>
          </div>
        </div>
      )}
    </dialog>
    </>
  );
}
