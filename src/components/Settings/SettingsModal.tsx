import { useEffect, useRef, useState } from 'react';
import {
  Download,
  Keyboard,
  Monitor,
  Moon,
  Palette,
  Puzzle,
  SlidersHorizontal,
  Sun,
  X,
} from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import { api } from '../../lib/tauri';
import { BUILTIN_PLUGINS } from '../../plugins/registry';
import { APP_NAME, APP_VERSION, GITHUB_RELEASES_URL } from '../../lib/appInfo';
import { openUrl } from '@tauri-apps/plugin-opener';
import type { AppPreferences, PandocEnvInfo, SettingsTab, ThemePreference } from '../../types';

const NAV_ITEMS: { id: SettingsTab; label: string; icon: typeof Palette }[] = [
  { id: 'general', label: '外观与编辑', icon: Palette },
  { id: 'export', label: 'Pandoc 导出', icon: Download },
  { id: 'plugins', label: '插件', icon: Puzzle },
  { id: 'shortcuts', label: '快捷键与关于', icon: Keyboard },
];

const SHORTCUTS = [
  { keys: 'Ctrl / Cmd + ,', desc: '打开设置中心' },
  { keys: 'Ctrl / Cmd + /', desc: '切换「实时渲染模式」与「纯源码模式」' },
  { keys: 'Ctrl / Cmd + S', desc: '立即保存当前文档' },
  { keys: 'Ctrl / Cmd + Shift + S', desc: '另存为新文件' },
  { keys: 'Ctrl / Cmd + N', desc: '新建空白文档' },
  { keys: 'Ctrl / Cmd + O', desc: '打开单个 Markdown 文件' },
  { keys: 'Ctrl / Cmd + Shift + O', desc: '打开本地文件夹工作区' },
  { keys: 'Ctrl / Cmd + P', desc: '快速切换工作区文件' },
  { keys: 'Ctrl / Cmd + \\', desc: '折叠 / 展开左侧栏（文档树 / 大纲）' },
  { keys: 'Ctrl / Cmd + E', desc: '打开 Pandoc 导出弹窗' },
  { keys: 'Ctrl / Cmd + Shift + J', desc: '切换专注写作模式（Esc 退出）' },
  { keys: 'Ctrl / Cmd + Shift + F', desc: '折叠 / 展开 flomo 侧栏（启用插件时）' },
];

export function SettingsModal() {
  const open = useAppStore((s) => s.settingsModalOpen);
  const tab = useAppStore((s) => s.settingsTab);
  const theme = useAppStore((s) => s.theme);
  const fontPreset = useAppStore((s) => s.fontPreset);
  const preferences = useAppStore((s) => s.preferences);
  const enabledPlugins = useAppStore((s) => s.enabledPlugins);

  const setOpen = useAppStore((s) => s.setSettingsModalOpen);
  const setTab = useAppStore((s) => s.setSettingsTab);
  const setTheme = useAppStore((s) => s.setTheme);
  const setFontPreset = useAppStore((s) => s.setFontPreset);
  const setPreferences = useAppStore((s) => s.setPreferences);
  const setPluginEnabled = useAppStore((s) => s.setPluginEnabled);
  const startTypographyAdjust = useAppStore((s) => s.startTypographyAdjust);
  const showToast = useAppStore((s) => s.showToast);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [pandocEnv, setPandocEnv] = useState<PandocEnvInfo | null>(null);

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
    if (!open || tab !== 'export') return;
    api
      .detectPandoc(preferences.pandocPath || null)
      .then(setPandocEnv)
      .catch(() => {});
  }, [open, tab, preferences.pandocPath]);

  const updatePref = <K extends keyof AppPreferences>(key: K, value: AppPreferences[K]) => {
    setPreferences({ [key]: value } as Partial<AppPreferences>);
    api.setSetting(`pref.${key}`, String(value)).catch(() => {});
  };

  const togglePlugin = (pluginId: string, next: boolean) => {
    setPluginEnabled(pluginId, next);
    api.setSetting(`plugin.${pluginId}.enabled`, String(next)).catch(() => {});
    const plugin = BUILTIN_PLUGINS.find((p) => p.id === pluginId);
    if (plugin) {
      showToast(`${next ? '已启用' : '已停用'}插件：${plugin.name}`, 'info');
    }
  };

  return (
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
                      默认跟随操作系统外观切换宣纸素墨 / 夜读松烟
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
                      人文衬线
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
                      现代无衬线
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4 pt-1">
                  <div>
                    <div className="text-[var(--ink-primary)]">行距与页宽</div>
                    <div className="text-[11.5px] text-[var(--ink-secondary)]">
                      设置时自动隐藏弹窗，在当前编辑文档上拖动滑块实时预览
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
                      <span>实时调节</span>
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
                    <div className="text-[var(--ink-primary)]">本地文件自动保存</div>
                    <div className="text-[11.5px] text-[var(--ink-secondary)]">
                      停止输入后自动原子写入磁盘，遇到外部更改冲突会自动暂停保护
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
                      自动保存防抖延迟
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
                    : '未在 PATH 中检测到 Pandoc，可在下方指定可执行文件路径'}
                </p>
              </div>

              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-[var(--ink-secondary)]">
                  Pandoc 可执行路径（留空默认使用系统 PATH）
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
                  默认 Word 样式模板（--reference-doc）
                </span>
                <input
                  value={preferences.pandocDefaultReferenceDoc}
                  onChange={(e) => updatePref('pandocDefaultReferenceDoc', e.target.value)}
                  placeholder="可选：本地 .docx 模板绝对路径"
                  className="px-2.5 py-1.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-[12.5px]"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[12px] text-[var(--ink-secondary)]">
                  默认额外 CLI 参数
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
                  <span>导出时默认自动生成目录（`--toc`）</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={preferences.pandocDefaultNumberSections}
                    onChange={(e) => updatePref('pandocDefaultNumberSections', e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>导出时默认章节标题编号（`--number-sections`）</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={preferences.pandocDefaultEmbedPaperCss}
                    onChange={(e) => updatePref('pandocDefaultEmbedPaperCss', e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>导出 HTML 时默认内嵌「纸墨人文」阅读样式</span>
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
                  按需开启扩展功能；停用后对应界面入口与右键菜单将自动隐藏，保持核心写作界面纯净。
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
                          aria-label={`开关 ${plugin.name}`}
                          className="sr-only peer"
                        />
                        <div className="w-9 h-5 rounded-full bg-[var(--border-strong)] peer-checked:bg-[var(--accent)] transition-colors after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:w-4 after:h-4 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-4" />
                      </label>
                    </div>

                    {isEnabled && SettingsSection && <SettingsSection />}
                  </div>
                );
              })}
            </section>
          )}

          {tab === 'shortcuts' && (
            <section className="flex flex-col gap-4">
              <div>
                <h2 className="text-[13.5px] font-semibold text-[var(--ink-primary)]">
                  键盘快捷键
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

              <div className="p-3 rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-hairline)] text-[12px] text-[var(--ink-secondary)] flex items-center justify-between gap-2">
                <span>
                  {APP_NAME} v{APP_VERSION} — 轻盈的创意写作工具
                </span>
                <button
                  type="button"
                  onClick={() => openUrl(GITHUB_RELEASES_URL)}
                  className="text-[var(--accent)] hover:underline shrink-0"
                >
                  查看更新 (Releases)
                </button>
              </div>
            </section>
          )}
        </div>
      </div>
    </dialog>
  );
}
