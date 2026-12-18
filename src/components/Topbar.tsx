import { useEffect, useRef, useState } from 'react';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  ChevronDown,
  Code2,
  Download,
  ExternalLink,
  Eye,
  FileInput,
  FilePlus2,
  FolderOpen,
  Keyboard,
  Maximize2,
  Minimize2,
  PanelLeft,
  Save,
  SaveAll,
  Search,
  Settings,
} from 'lucide-react';
import { useAppStore } from '../stores/useAppStore';
import { getEnabledPlugins } from '../plugins/registry';
import {
  APP_NAME,
  APP_VERSION,
  GITHUB_RELEASES_URL,
  GITHUB_REPO_URL,
} from '../lib/appInfo';

interface TopbarProps {
  onNewFile: () => void;
  onOpenFile: () => void;
  onOpenWorkspace: () => void;
  onSave: () => void;
  onSaveAs: () => void;
}

type OpenMenu = 'file' | 'about' | null;

export function Topbar({
  onNewFile,
  onOpenFile,
  onOpenWorkspace,
  onSave,
  onSaveAs,
}: TopbarProps) {
  const currentFileName = useAppStore((s) => s.currentFileName);
  const isDirty = useAppStore((s) => s.isDirty);
  const isSaving = useAppStore((s) => s.isSaving);
  const mode = useAppStore((s) => s.mode);
  const leftSidebarOpen = useAppStore((s) => s.leftSidebarOpen);
  const focusMode = useAppStore((s) => s.focusMode);
  const enabledPlugins = useAppStore((s) => s.enabledPlugins);

  const toggleLeftSidebar = useAppStore((s) => s.toggleLeftSidebar);
  const setMode = useAppStore((s) => s.setMode);
  const toggleFocusMode = useAppStore((s) => s.toggleFocusMode);
  const setExportModalOpen = useAppStore((s) => s.setExportModalOpen);
  const openSettingsModal = useAppStore((s) => s.openSettingsModal);
  const setQuickSwitcherOpen = useAppStore((s) => s.setQuickSwitcherOpen);

  const activePlugins = getEnabledPlugins(enabledPlugins);

  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [openMenu]);

  const runMenuAction = (fn: () => void) => {
    setOpenMenu(null);
    fn();
  };

  return (
    <header
      className={`h-[42px] shrink-0 grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] select-none transition-opacity duration-200 ${
        focusMode ? 'opacity-0 hover:opacity-100' : 'opacity-100'
      }`}
    >
      {/* Left: Sidebar toggle + Desktop dropdown menus (File / About) */}
      <div
        ref={menuContainerRef}
        className="flex items-center gap-0.5 min-w-0 justify-self-start"
      >
        <button
          type="button"
          onClick={toggleLeftSidebar}
          title="切换左侧栏 (Ctrl+\)"
          aria-label="切换左侧栏"
          className={`p-1.5 rounded-md transition-colors ${
            leftSidebarOpen
              ? 'text-[var(--ink-primary)] bg-[var(--bg-subtle)]'
              : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
          }`}
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        {/* File Dropdown */}
        <div className="relative">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={openMenu === 'file'}
            onClick={() => setOpenMenu((m) => (m === 'file' ? null : 'file'))}
            onMouseEnter={() => {
              if (openMenu && openMenu !== 'file') setOpenMenu('file');
            }}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[12.5px] transition-colors ${
              openMenu === 'file'
                ? 'bg-[var(--bg-subtle)] text-[var(--ink-primary)] font-medium'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            <span>文件</span>
            <ChevronDown className="w-3 h-3 opacity-65" />
          </button>

          {openMenu === 'file' && (
            <div
              role="menu"
              aria-label="文件菜单"
              className="absolute left-0 top-full mt-1 z-50 w-[236px] rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] p-1 shadow-lg text-[12.5px]"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(onNewFile)}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
              >
                <span className="flex items-center gap-2">
                  <FilePlus2 className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                  <span>新建文件</span>
                </span>
                <span className="text-[11px] text-[var(--ink-muted)] font-mono">Ctrl+N</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(onOpenFile)}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
              >
                <span className="flex items-center gap-2">
                  <FileInput className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                  <span>打开文件…</span>
                </span>
                <span className="text-[11px] text-[var(--ink-muted)] font-mono">Ctrl+O</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(onOpenWorkspace)}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
              >
                <span className="flex items-center gap-2">
                  <FolderOpen className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                  <span>打开文件夹工作区…</span>
                </span>
                <span className="text-[11px] text-[var(--ink-muted)] font-mono">Ctrl+⇧+O</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => setQuickSwitcherOpen(true))}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
              >
                <span className="flex items-center gap-2">
                  <Search className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                  <span>快速切换文档</span>
                </span>
                <span className="text-[11px] text-[var(--ink-muted)] font-mono">Ctrl+P</span>
              </button>

              <div className="my-1 border-t border-[var(--border-hairline)]" />

              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(onSave)}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
              >
                <span className="flex items-center gap-2">
                  <Save className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                  <span>保存</span>
                </span>
                <span className="text-[11px] text-[var(--ink-muted)] font-mono">Ctrl+S</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(onSaveAs)}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
              >
                <span className="flex items-center gap-2">
                  <SaveAll className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                  <span>另存为…</span>
                </span>
                <span className="text-[11px] text-[var(--ink-muted)] font-mono">Ctrl+⇧+S</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => setExportModalOpen(true))}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
              >
                <span className="flex items-center gap-2">
                  <Download className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                  <span>导出为…</span>
                </span>
                <span className="text-[11px] text-[var(--ink-muted)] font-mono">Ctrl+E</span>
              </button>

              <div className="my-1 border-t border-[var(--border-hairline)]" />

              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => openSettingsModal('general'))}
                className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
              >
                <span className="flex items-center gap-2">
                  <Settings className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                  <span>选项</span>
                </span>
                <span className="text-[11px] text-[var(--ink-muted)] font-mono">Ctrl+,</span>
              </button>
            </div>
          )}
        </div>

        {/* About Dropdown */}
        <div className="relative">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={openMenu === 'about'}
            onClick={() => setOpenMenu((m) => (m === 'about' ? null : 'about'))}
            onMouseEnter={() => {
              if (openMenu && openMenu !== 'about') setOpenMenu('about');
            }}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[12.5px] transition-colors ${
              openMenu === 'about'
                ? 'bg-[var(--bg-subtle)] text-[var(--ink-primary)] font-medium'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            <span>关于</span>
            <ChevronDown className="w-3 h-3 opacity-65" />
          </button>

          {openMenu === 'about' && (
            <div
              role="menu"
              aria-label="关于菜单"
              className="absolute left-0 top-full mt-1 z-50 w-[252px] rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] p-1 shadow-lg text-[12.5px]"
            >
              <div className="px-2.5 py-2 border-b border-[var(--border-hairline)]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--ink-primary)]">
                    {APP_NAME}
                  </span>
                  <span className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--ink-secondary)] tabular-nums font-mono">
                    v{APP_VERSION}
                  </span>
                </div>
                <p className="text-[11.5px] text-[var(--ink-secondary)] mt-1 leading-relaxed">
                  轻盈的创意写作工具
                </p>
              </div>

              <div className="pt-1 flex flex-col gap-0.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runMenuAction(() => openUrl(GITHUB_RELEASES_URL))}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[var(--accent)] hover:bg-[var(--accent-soft)] font-medium transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <Download className="w-3.5 h-3.5" />
                    <span>检查更新（Releases）</span>
                  </span>
                  <ExternalLink className="w-3 h-3 opacity-75" />
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runMenuAction(() => openUrl(GITHUB_REPO_URL))}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <ExternalLink className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                    <span>GitHub 开源仓库</span>
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runMenuAction(() => openSettingsModal('shortcuts'))}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <Keyboard className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                    <span>快捷键速查</span>
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Center: Current document title + non-shifting dirty indicator */}
      <div className="justify-self-center flex items-center gap-2 min-w-0 max-w-[320px]">
        <span className="w-1.5 h-1.5 shrink-0" aria-hidden="true" />
        <span
          title={currentFileName}
          className="text-[13px] font-medium text-[var(--ink-primary)] truncate"
        >
          {currentFileName}
        </span>
        <span
          title={isDirty ? '有未保存改动' : ''}
          aria-hidden={!isDirty}
          className={`w-1.5 h-1.5 rounded-full bg-[var(--amber)] shrink-0 transition-opacity duration-150 ${
            isDirty ? 'opacity-100' : 'opacity-0'
          }`}
        />
      </div>

      {/* Right: Quick actions | Render mode switch | Plugin & Focus controls */}
      <div className="flex items-center gap-1 justify-self-end">
        {/* Quick actions in logical order: New -> Save -> Export */}
        <button
          type="button"
          onClick={onNewFile}
          title="新建文件 (Ctrl+N)"
          aria-label="新建文件"
          className="p-1.5 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
        >
          <FilePlus2 className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onSave}
          disabled={isSaving}
          title={isSaving ? '正在保存…' : '保存 (Ctrl+S)'}
          aria-label="保存文档"
          className={`p-1.5 rounded-md transition-colors ${
            isDirty
              ? 'text-[var(--accent)] hover:bg-[var(--accent-soft)]'
              : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]'
          }`}
        >
          <Save className={`w-4 h-4 ${isSaving ? 'opacity-50' : ''}`} />
        </button>

        <button
          type="button"
          onClick={() => setExportModalOpen(true)}
          title="导出为… (Ctrl+E)"
          aria-label="导出文档"
          className="p-1.5 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
        >
          <Download className="w-4 h-4" />
        </button>

        <span className="h-4 w-px bg-[var(--border-hairline)] mx-1" aria-hidden="true" />

        {/* Render mode segmented switch positioned cleanly on the right */}
        <div
          role="group"
          aria-label="编辑模式切换"
          className="flex items-center p-0.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-hairline)]"
        >
          <button
            type="button"
            onClick={() => setMode('wysiwyg')}
            title="实时渲染模式 (Ctrl+/)"
            className={`flex items-center gap-1 px-2 py-0.5 rounded-md text-[12px] font-medium transition-colors ${
              mode === 'wysiwyg'
                ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] shadow-xs'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">实时渲染</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('source')}
            title="纯源码模式 (Ctrl+/)"
            className={`flex items-center gap-1 px-2 py-0.5 rounded-md text-[12px] font-medium transition-colors ${
              mode === 'source'
                ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] shadow-xs'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">源码</span>
          </button>
        </div>

        {/* Enabled plugin toolbar controls (e.g. flomo) + Focus mode */}
        {activePlugins.some((p) => p.TopbarButton) && (
          <span className="h-4 w-px bg-[var(--border-hairline)] mx-1" aria-hidden="true" />
        )}

        {activePlugins.map((plugin) => {
          const TopbarButton = plugin.TopbarButton;
          return TopbarButton ? <TopbarButton key={plugin.id} /> : null;
        })}

        <button
          type="button"
          onClick={toggleFocusMode}
          title={focusMode ? '退出专注模式 (Esc)' : '专注模式 (Ctrl+Shift+J)'}
          aria-label="切换专注模式"
          className="p-1.5 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
        >
          {focusMode ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
        </button>
      </div>
    </header>
  );
}
