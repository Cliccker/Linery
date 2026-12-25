import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  Check,
  ChevronDown,
  Code2,
  Download,
  Eye,
  FileInput,
  FilePlus2,
  FolderOpen,
  Loader2,
  Maximize2,
  Minimize2,
  Palette,
  PanelLeft,
  PanelRight,
  Puzzle,
  RefreshCw,
  Save,
  SaveAll,
  Search,
  Settings,
  SlidersHorizontal,
} from 'lucide-react';
import { useAppStore } from '../stores/useAppStore';
import { api } from '../lib/tauri';
import { SKIN_DEFINITIONS, SKIN_SETTING_KEY } from '../lib/skins';
import { getEnabledPlugins } from '../plugins/registry';
import type { LineryPlugin } from '../plugins/types';
import { IconButton, SegmentedControl, type SegmentedOption } from './ui';
import type { EditorMode } from '../types';

interface TopbarProps {
  onNewFile: () => void;
  onOpenFile: () => void;
  onOpenWorkspace: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onCheckUpdates: () => void;
}

type MenuKey = 'file' | 'view' | 'plugins';
type OpenMenu = MenuKey | null;

const MENU_ORDER: readonly MenuKey[] = ['file', 'view', 'plugins'];

const MODE_OPTIONS: SegmentedOption<EditorMode>[] = [
  {
    id: 'wysiwyg',
    label: <Eye className="w-3.5 h-3.5" aria-hidden="true" />,
    title: '实时渲染模式 (Ctrl+/)',
    ariaLabel: '实时渲染模式',
  },
  {
    id: 'source',
    label: <Code2 className="w-3.5 h-3.5" aria-hidden="true" />,
    title: '纯源码模式 (Ctrl+/)',
    ariaLabel: '纯源码模式',
  },
];

function PluginRightSidebarViewItem({
  useControl,
  onCloseMenu,
}: {
  useControl: NonNullable<LineryPlugin['useRightSidebarControl']>;
  onCloseMenu: () => void;
}) {
  const ctrl = useControl();
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={ctrl.isOpen}
      onClick={() => {
        onCloseMenu();
        ctrl.toggle();
      }}
      className="ln-menu-item"
    >
      <span className="flex items-center gap-2">
        <PanelRight className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
        <span>{ctrl.label}</span>
      </span>
      <span className="flex items-center gap-1.5">
        {ctrl.isOpen && (
          <Check className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
        )}
        {ctrl.shortcut && (
          <span className="text-[11px] text-[var(--ink-secondary)] font-mono">
            {ctrl.shortcut}
          </span>
        )}
      </span>
    </button>
  );
}

export function Topbar({
  onNewFile,
  onOpenFile,
  onOpenWorkspace,
  onSave,
  onSaveAs,
  onCheckUpdates,
}: TopbarProps) {
  const currentFileName = useAppStore((s) => s.currentFileName);
  const isDirty = useAppStore((s) => s.isDirty);
  const isSaving = useAppStore((s) => s.isSaving);
  const mode = useAppStore((s) => s.mode);
  const skin = useAppStore((s) => s.skin);
  const leftSidebarOpen = useAppStore((s) => s.leftSidebarOpen);
  const focusMode = useAppStore((s) => s.focusMode);
  const enabledPlugins = useAppStore((s) => s.enabledPlugins);

  const toggleLeftSidebar = useAppStore((s) => s.toggleLeftSidebar);
  const setMode = useAppStore((s) => s.setMode);
  const setSkin = useAppStore((s) => s.setSkin);
  const toggleFocusMode = useAppStore((s) => s.toggleFocusMode);
  const setExportModalOpen = useAppStore((s) => s.setExportModalOpen);
  const openSettingsModal = useAppStore((s) => s.openSettingsModal);
  const setQuickSwitcherOpen = useAppStore((s) => s.setQuickSwitcherOpen);
  const startTypographyAdjust = useAppStore((s) => s.startTypographyAdjust);

  const activePlugins = getEnabledPlugins(enabledPlugins);
  const menuPlugins = activePlugins.filter((p) => Boolean(p.TopbarMenuItems));
  const rightSidebarPlugins = activePlugins.filter((p) => Boolean(p.RightSidebarToggle));

  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const triggerRefs = useRef<Record<MenuKey, HTMLButtonElement | null>>({
    file: null,
    view: null,
    plugins: null,
  });
  const activeMenuRef = useRef<HTMLDivElement | null>(null);

  const closeMenuAndRefocus = useCallback((menu: OpenMenu) => {
    setOpenMenu(null);
    if (menu) {
      triggerRefs.current[menu]?.focus();
    }
  }, []);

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
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMenuAndRefocus(openMenu);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [openMenu, closeMenuAndRefocus]);

  // Auto-focus first enabled menuitem when switching/opening categorical menus
  useEffect(() => {
    if (!openMenu) return;
    const frame = window.requestAnimationFrame(() => {
      const first = activeMenuRef.current?.querySelector<HTMLButtonElement>(
        'button[role^="menuitem"]:not([disabled])'
      );
      first?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [openMenu]);

  const cycleMenuKey = (current: MenuKey, dir: 1 | -1): MenuKey => {
    const idx = MENU_ORDER.indexOf(current);
    return MENU_ORDER[(idx + dir + MENU_ORDER.length) % MENU_ORDER.length];
  };

  const handleTriggerKeyDown = (key: MenuKey, e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpenMenu(key);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      triggerRefs.current[cycleMenuKey(key, 1)]?.focus();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      triggerRefs.current[cycleMenuKey(key, -1)]?.focus();
    }
  };

  const handleMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const menu = activeMenuRef.current;
    if (!menu || !openMenu) return;
    const items = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('button[role^="menuitem"]:not([disabled])')
    );
    const currentIdx = items.indexOf(document.activeElement as HTMLButtonElement);

    switch (e.key) {
      case 'ArrowDown':
        if (items.length > 0) {
          e.preventDefault();
          items[(currentIdx + 1) % items.length]?.focus();
        }
        break;
      case 'ArrowUp':
        if (items.length > 0) {
          e.preventDefault();
          items[currentIdx <= 0 ? items.length - 1 : currentIdx - 1]?.focus();
        }
        break;
      case 'Home':
        if (items.length > 0) {
          e.preventDefault();
          items[0]?.focus();
        }
        break;
      case 'End':
        if (items.length > 0) {
          e.preventDefault();
          items[items.length - 1]?.focus();
        }
        break;
      case 'ArrowRight':
        e.preventDefault();
        setOpenMenu(cycleMenuKey(openMenu, 1));
        break;
      case 'ArrowLeft':
        e.preventDefault();
        setOpenMenu(cycleMenuKey(openMenu, -1));
        break;
      case 'Tab':
        setOpenMenu(null);
        break;
      default:
        break;
    }
  };

  const closeMenu = useCallback(() => setOpenMenu(null), []);

  const runMenuAction = (fn: () => void) => {
    setOpenMenu(null);
    fn();
  };

  return (
    <header
      className={`h-[var(--topbar-height)] shrink-0 grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-2.5 border-b border-[var(--border-topbar)] bg-[var(--bg-topbar)] select-none transition-opacity duration-200 ${
        focusMode ? 'opacity-0 hover:opacity-100 focus-within:opacity-100' : 'opacity-100'
      }`}
    >
      {/* Left: Left sidebar toggle | Categorical dropdown menus (文件 / 视图 / 插件) */}
      <div
        ref={menuContainerRef}
        className="flex items-center gap-0.5 min-w-0 justify-self-start"
      >
        <IconButton
          onClick={toggleLeftSidebar}
          tone={leftSidebarOpen ? 'active' : 'neutral'}
          aria-pressed={leftSidebarOpen}
          title="切换左侧栏 (Ctrl+\)"
          aria-label="切换左侧栏"
          className="w-7 h-7"
        >
          <PanelLeft className="w-4 h-4" aria-hidden="true" />
        </IconButton>

        <span
          role="separator"
          aria-orientation="vertical"
          className="h-3.5 border-l border-[var(--border-hairline)] mx-1"
        />

        {/* 1. 文件 ▾ */}
        <div className="relative">
          <IconButton
            ref={(el) => {
              triggerRefs.current.file = el;
            }}
            tone={openMenu === 'file' ? 'active' : 'neutral'}
            aria-haspopup="menu"
            aria-expanded={openMenu === 'file'}
            onClick={() => setOpenMenu((m) => (m === 'file' ? null : 'file'))}
            onMouseEnter={() => {
              if (openMenu && openMenu !== 'file') setOpenMenu('file');
            }}
            onKeyDown={(e) => handleTriggerKeyDown('file', e)}
            className={`h-7 px-2 text-[12.5px] ${openMenu === 'file' ? 'font-medium' : ''}`}
          >
            <span>文件</span>
            <ChevronDown className="w-3 h-3 opacity-60" aria-hidden="true" />
          </IconButton>

          {openMenu === 'file' && (
            <div
              ref={activeMenuRef}
              role="menu"
              aria-label="文件菜单"
              tabIndex={-1}
              onKeyDown={handleMenuKeyDown}
              className="ln-menu absolute left-0 top-full mt-1.5 z-50 w-[238px] p-1"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(onNewFile)}
                className="ln-menu-item"
              >
                <span className="flex items-center gap-2">
                  <FilePlus2 className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                  <span>新建文档</span>
                </span>
                <span className="text-[11px] text-[var(--ink-secondary)] font-mono">Ctrl+N</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(onOpenFile)}
                className="ln-menu-item"
              >
                <span className="flex items-center gap-2">
                  <FileInput className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                  <span>打开文档…</span>
                </span>
                <span className="text-[11px] text-[var(--ink-secondary)] font-mono">Ctrl+O</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(onOpenWorkspace)}
                className="ln-menu-item"
              >
                <span className="flex items-center gap-2">
                  <FolderOpen className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                  <span>打开工作区…</span>
                </span>
                <span className="text-[11px] text-[var(--ink-secondary)] font-mono">Ctrl+⇧+O</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => setQuickSwitcherOpen(true))}
                className="ln-menu-item"
              >
                <span className="flex items-center gap-2">
                  <Search className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                  <span>切换文档</span>
                </span>
                <span className="text-[11px] text-[var(--ink-secondary)] font-mono">Ctrl+P</span>
              </button>

              <div className="my-1 border-t border-[var(--border-hairline)]" role="separator" />

              <button
                type="button"
                role="menuitem"
                disabled={isSaving}
                onClick={() => runMenuAction(onSave)}
                className="ln-menu-item"
              >
                <span className="flex items-center gap-2">
                  <Save className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                  <span>{isSaving ? '保存中…' : '保存文档'}</span>
                </span>
                <span className="text-[11px] text-[var(--ink-secondary)] font-mono">Ctrl+S</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(onSaveAs)}
                className="ln-menu-item"
              >
                <span className="flex items-center gap-2">
                  <SaveAll className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                  <span>另存为…</span>
                </span>
                <span className="text-[11px] text-[var(--ink-secondary)] font-mono">Ctrl+⇧+S</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => setExportModalOpen(true))}
                className="ln-menu-item"
              >
                <span className="flex items-center gap-2">
                  <Download className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                  <span>导出文档…</span>
                </span>
                <span className="text-[11px] text-[var(--ink-secondary)] font-mono">Ctrl+E</span>
              </button>

              <div className="my-1 border-t border-[var(--border-hairline)]" role="separator" />

              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => openSettingsModal('general'))}
                className="ln-menu-item"
              >
                <span className="flex items-center gap-2">
                  <Settings className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                  <span>设置</span>
                </span>
                <span className="text-[11px] text-[var(--ink-secondary)] font-mono">Ctrl+,</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(onCheckUpdates)}
                className="ln-menu-item"
              >
                <span className="flex items-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                  <span>检查更新</span>
                </span>
              </button>
            </div>
          )}
        </div>

        {/* 2. 视图 ▾ */}
        <div className="relative">
          <IconButton
            ref={(el) => {
              triggerRefs.current.view = el;
            }}
            tone={openMenu === 'view' ? 'active' : 'neutral'}
            aria-haspopup="menu"
            aria-expanded={openMenu === 'view'}
            onClick={() => setOpenMenu((m) => (m === 'view' ? null : 'view'))}
            onMouseEnter={() => {
              if (openMenu && openMenu !== 'view') setOpenMenu('view');
            }}
            onKeyDown={(e) => handleTriggerKeyDown('view', e)}
            className={`h-7 px-2 text-[12.5px] ${openMenu === 'view' ? 'font-medium' : ''}`}
          >
            <span>视图</span>
            <ChevronDown className="w-3 h-3 opacity-60" aria-hidden="true" />
          </IconButton>

          {openMenu === 'view' && (
            <div
              ref={activeMenuRef}
              role="menu"
              aria-label="视图菜单"
              tabIndex={-1}
              onKeyDown={handleMenuKeyDown}
              className="ln-menu absolute left-0 top-full mt-1.5 z-50 w-[244px] p-1"
            >
              <button
                type="button"
                role="menuitemradio"
                aria-checked={mode === 'wysiwyg'}
                onClick={() => runMenuAction(() => setMode('wysiwyg'))}
                className="ln-menu-item"
              >
                <span className="flex items-center gap-2">
                  <Eye className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                  <span>实时渲染模式</span>
                </span>
                <span className="flex items-center gap-1.5">
                  {mode === 'wysiwyg' && (
                    <Check className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                  )}
                  <span className="text-[11px] text-[var(--ink-secondary)] font-mono">Ctrl+/</span>
                </span>
              </button>

              <button
                type="button"
                role="menuitemradio"
                aria-checked={mode === 'source'}
                onClick={() => runMenuAction(() => setMode('source'))}
                className="ln-menu-item"
              >
                <span className="flex items-center gap-2">
                  <Code2 className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                  <span>纯源码模式</span>
                </span>
                <span className="flex items-center gap-1.5">
                  {mode === 'source' && (
                    <Check className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                  )}
                  <span className="text-[11px] text-[var(--ink-secondary)] font-mono">Ctrl+/</span>
                </span>
              </button>

              <div className="my-1 border-t border-[var(--border-hairline)]" role="separator" />

              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={leftSidebarOpen}
                onClick={() => runMenuAction(toggleLeftSidebar)}
                className="ln-menu-item"
              >
                <span className="flex items-center gap-2">
                  <PanelLeft className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                  <span>切换左侧栏</span>
                </span>
                <span className="flex items-center gap-1.5">
                  {leftSidebarOpen && (
                    <Check className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                  )}
                  <span className="text-[11px] text-[var(--ink-secondary)] font-mono">Ctrl+\</span>
                </span>
              </button>

              {activePlugins.map((plugin) =>
                plugin.useRightSidebarControl ? (
                  <PluginRightSidebarViewItem
                    key={plugin.id}
                    useControl={plugin.useRightSidebarControl}
                    onCloseMenu={closeMenu}
                  />
                ) : null
              )}

              <div className="my-1 border-t border-[var(--border-hairline)]" role="separator" />

              <div className="px-2.5 pt-1 pb-0.5 text-[11px] font-medium text-[var(--ink-secondary)]">
                界面皮肤
              </div>

              {SKIN_DEFINITIONS.map((skinDef) => {
                const selected = skin === skinDef.id;
                return (
                  <button
                    key={skinDef.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    onClick={() =>
                      runMenuAction(() => {
                        setSkin(skinDef.id);
                        api.setSetting(SKIN_SETTING_KEY, skinDef.id).catch(() => {});
                      })
                    }
                    className="ln-menu-item"
                  >
                    <span className="flex items-center gap-2">
                      <Palette
                        className="w-3.5 h-3.5 text-[var(--ink-muted)]"
                        aria-hidden="true"
                      />
                      <span>{skinDef.name}</span>
                    </span>
                    {selected && (
                      <Check
                        className="w-3.5 h-3.5 text-[var(--accent)]"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}

              <div className="my-1 border-t border-[var(--border-hairline)]" role="separator" />

              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(startTypographyAdjust)}
                className="ln-menu-item"
              >
                <span className="flex items-center gap-2">
                  <SlidersHorizontal
                    className="w-3.5 h-3.5 text-[var(--ink-muted)]"
                    aria-hidden="true"
                  />
                  <span>调节行距与页宽</span>
                </span>
              </button>

              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={focusMode}
                onClick={() => runMenuAction(toggleFocusMode)}
                className="ln-menu-item"
              >
                <span className="flex items-center gap-2">
                  {focusMode ? (
                    <Minimize2 className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                  ) : (
                    <Maximize2 className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                  )}
                  <span>专注模式</span>
                </span>
                <span className="flex items-center gap-1.5">
                  {focusMode && (
                    <Check className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                  )}
                  <span className="text-[11px] text-[var(--ink-secondary)] font-mono">Ctrl+⇧+J</span>
                </span>
              </button>
            </div>
          )}
        </div>

        {/* 3. 插件 ▾ */}
        <div className="relative">
          <IconButton
            ref={(el) => {
              triggerRefs.current.plugins = el;
            }}
            tone={openMenu === 'plugins' ? 'active' : 'neutral'}
            aria-haspopup="menu"
            aria-expanded={openMenu === 'plugins'}
            onClick={() => setOpenMenu((m) => (m === 'plugins' ? null : 'plugins'))}
            onMouseEnter={() => {
              if (openMenu && openMenu !== 'plugins') setOpenMenu('plugins');
            }}
            onKeyDown={(e) => handleTriggerKeyDown('plugins', e)}
            className={`h-7 px-2 text-[12.5px] ${openMenu === 'plugins' ? 'font-medium' : ''}`}
          >
            <span>插件</span>
            {activePlugins.map((plugin) => {
              const BusyDot = plugin.TopbarBusyDot;
              return BusyDot ? <BusyDot key={plugin.id} /> : null;
            })}
            <ChevronDown className="w-3 h-3 opacity-60" aria-hidden="true" />
          </IconButton>

          {openMenu === 'plugins' && (
            <div
              ref={activeMenuRef}
              role="menu"
              aria-label="插件菜单"
              tabIndex={-1}
              onKeyDown={handleMenuKeyDown}
              className="ln-menu absolute left-0 top-full mt-1.5 z-50 w-[238px] p-1"
            >
              {menuPlugins.length > 0 ? (
                menuPlugins.map((plugin, idx) => {
                  const MenuItems = plugin.TopbarMenuItems!;
                  return (
                    <Fragment key={plugin.id}>
                      {idx > 0 && (
                        <div
                          className="my-1 border-t border-[var(--border-hairline)]"
                          role="separator"
                        />
                      )}
                      <MenuItems onCloseMenu={closeMenu} />
                    </Fragment>
                  );
                })
              ) : (
                <div className="px-2.5 py-1.5 text-[12px] text-[var(--ink-secondary)]">
                  暂无已启用插件
                </div>
              )}

              <div className="my-1 border-t border-[var(--border-hairline)]" role="separator" />

              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => openSettingsModal('plugins'))}
                className="ln-menu-item"
              >
                <span className="flex items-center gap-2">
                  <Puzzle className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                  <span>管理插件…</span>
                </span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Center: Current document title + non-shifting dirty/saving indicator */}
      <div className="justify-self-center flex items-center gap-1.5 min-w-0 max-w-[340px]">
        <span className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span
          title={currentFileName}
          className="text-[13px] font-medium text-[var(--ink-primary)] truncate"
        >
          {currentFileName}
        </span>
        {isSaving ? (
          <span
            title="保存中…"
            aria-label="保存中"
            className="w-3.5 h-3.5 inline-flex items-center justify-center shrink-0 text-[var(--ink-muted)]"
          >
            <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
          </span>
        ) : (
          <button
            type="button"
            disabled={!isDirty}
            tabIndex={isDirty ? 0 : -1}
            onClick={onSave}
            title={isDirty ? '有未保存改动，点击立即保存 (Ctrl+S)' : ''}
            aria-label="保存文档"
            aria-hidden={!isDirty}
            className={`w-3.5 h-3.5 inline-flex items-center justify-center rounded-full shrink-0 transition-opacity duration-150 ${
              isDirty
                ? 'opacity-100 cursor-pointer hover:bg-[var(--amber-soft)]'
                : 'opacity-0 pointer-events-none'
            }`}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--amber)]" />
          </button>
        )}
      </div>

      {/* Right: Mode switch | Settings · Focus · Symmetrical Right-Sidebar edge toggle */}
      <div className="flex items-center gap-0.5 justify-self-end">
        <SegmentedControl
          value={mode}
          onChange={setMode}
          options={MODE_OPTIONS}
          ariaLabel="编辑模式切换"
          itemClassName="px-2 py-1"
        />

        <span
          role="separator"
          aria-orientation="vertical"
          className="h-3.5 border-l border-[var(--border-hairline)] mx-1"
        />

        <IconButton
          onClick={() => openSettingsModal('general')}
          title="设置 (Ctrl+,)"
          aria-label="打开设置"
          className="w-7 h-7"
        >
          <Settings className="w-4 h-4" aria-hidden="true" />
        </IconButton>

        <IconButton
          onClick={toggleFocusMode}
          tone={focusMode ? 'active' : 'neutral'}
          aria-pressed={focusMode}
          title={focusMode ? '退出专注模式 (Esc)' : '进入专注模式 (Ctrl+Shift+J)'}
          aria-label="切换专注模式"
          className="w-7 h-7"
        >
          {focusMode ? (
            <Minimize2 className="w-4 h-4" aria-hidden="true" />
          ) : (
            <Maximize2 className="w-4 h-4" aria-hidden="true" />
          )}
        </IconButton>

        {rightSidebarPlugins.map((plugin) => {
          const RightToggle = plugin.RightSidebarToggle!;
          return <RightToggle key={plugin.id} />;
        })}
      </div>
    </header>
  );
}
