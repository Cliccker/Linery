import { lazy } from 'react';
import { Check, PanelRight, Plus, StickyNote } from 'lucide-react';
import { api } from '../../lib/tauri';
import { useAppStore } from '../../stores/useAppStore';
import { IconButton } from '../../components/ui';
import type { LineryPlugin, PluginRightSidebarControl } from '../types';

const LazyFlomoSidebar = lazy(() =>
  import('./FlomoSidebar').then((m) => ({ default: m.FlomoSidebar }))
);
const LazyFlomoPluginSettings = lazy(() =>
  import('./FlomoPluginSettings').then((m) => ({ default: m.FlomoPluginSettings }))
);
const LazyFlomoComposerModal = lazy(() =>
  import('./FlomoComposerModal').then((m) => ({ default: m.FlomoComposerModal }))
);

function FlomoRightSidebarSlot(props: { onInsertMarkdown: (md: string) => void }) {
  const rightSidebarOpen = useAppStore((s) => s.rightSidebarOpen);
  if (!rightSidebarOpen) return null;
  return <LazyFlomoSidebar {...props} />;
}

function FlomoOverlayModalsSlot() {
  const composerOpen = useAppStore((s) => s.flomoComposerOpen);
  if (!composerOpen) return null;
  return <LazyFlomoComposerModal />;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function FlomoRightSidebarToggle() {
  const rightSidebarOpen = useAppStore((s) => s.rightSidebarOpen);
  const toggleRightSidebar = useAppStore((s) => s.toggleRightSidebar);

  return (
    <IconButton
      onClick={toggleRightSidebar}
      tone={rightSidebarOpen ? 'active' : 'neutral'}
      aria-pressed={rightSidebarOpen}
      title="切换 flomo 侧栏 (Ctrl+Shift+F)"
      aria-label="切换 flomo 侧栏"
      className="w-7 h-7"
    >
      <PanelRight className="w-4 h-4" aria-hidden="true" />
    </IconButton>
  );
}

function FlomoTopbarMenuItems({ onCloseMenu }: { onCloseMenu: () => void }) {
  const rightSidebarOpen = useAppStore((s) => s.rightSidebarOpen);
  const toggleRightSidebar = useAppStore((s) => s.toggleRightSidebar);
  const openFlomoComposer = useAppStore((s) => s.openFlomoComposer);

  return (
    <>
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={rightSidebarOpen}
        onClick={() => {
          onCloseMenu();
          toggleRightSidebar();
        }}
        className="ln-menu-item"
      >
        <span className="flex items-center gap-2">
          <PanelRight className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
          <span>切换 flomo 侧栏</span>
        </span>
        <span className="flex items-center gap-1.5">
          {rightSidebarOpen && (
            <Check className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
          )}
          <span className="text-[11px] text-[var(--ink-secondary)] font-mono">Ctrl+⇧+F</span>
        </span>
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onCloseMenu();
          openFlomoComposer('');
        }}
        className="ln-menu-item"
      >
        <span className="flex items-center gap-2">
          <Plus className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
          <span>新建 flomo 卡片</span>
        </span>
      </button>
    </>
  );
}

function useFlomoRightSidebarControl(): PluginRightSidebarControl {
  const isOpen = useAppStore((s) => s.rightSidebarOpen);
  const toggle = useAppStore((s) => s.toggleRightSidebar);
  return {
    label: '切换 flomo 侧栏',
    shortcut: 'Ctrl+⇧+F',
    isOpen,
    toggle,
  };
}

export const flomoPlugin: LineryPlugin = {
  id: 'flomo',
  name: 'flomo 卡片',
  description:
    '接入 flomo 卡片：支持导入导出包、本地中文全文检索、云端增量同步、选中文本快速写入，以及卡片编辑与 #标签 渲染。',
  version: '0.2.0',
  defaultEnabled: false,
  Icon: StickyNote,
  shortcuts: [{ keys: 'Ctrl / Cmd + Shift + F', desc: '切换 flomo 侧栏' }],
  TopbarMenuItems: FlomoTopbarMenuItems,
  RightSidebarToggle: FlomoRightSidebarToggle,
  useRightSidebarControl: useFlomoRightSidebarControl,
  RightSidebar: FlomoRightSidebarSlot,
  SettingsSection: LazyFlomoPluginSettings,
  OverlayModals: FlomoOverlayModalsSlot,
  resolveInitialEnabled: async (settings) => {
    const st = await api.flomoGetStats();
    if (st.totalMemos > 0) return true;
    const hasPriorConfig =
      Boolean(settings['flomo_mcp_endpoint']) ||
      Boolean(settings['flomo_oauth_client_id']) ||
      Boolean(settings['flomo_mcp_fallback_days']);
    if (!hasPriorConfig) return false;
    const cfg = await api.flomoGetMcpConfig();
    return cfg.hasToken;
  },
  handleKeyDown: (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      useAppStore.getState().toggleRightSidebar();
      return true;
    }
    return false;
  },
  onDisable: () => {
    const state = useAppStore.getState();
    state.setRightSidebarOpen(false);
    state.setFlomoComposerOpen(false);
  },
  getEditorContextMenuItems: ({ selectedText }) => {
    const trimmed = selectedText.trim();
    if (!trimmed) return [];
    return [
      {
        id: 'flomo-send-selection',
        label: '发送到 flomo',
        requiresSelection: true,
        onSelect: (text) => {
          useAppStore.getState().openFlomoComposer(text.trim());
        },
      },
    ];
  },
  getLocalDataInfo: async () => {
    const info = await api.flomoGetLocalDataInfo();
    const hasData = info.memoCount > 0 || info.attachmentBytes > 0;
    if (!hasData) {
      return { hasData: false, summary: '暂无本地数据', sizeBytes: 0 };
    }
    const parts: string[] = [];
    if (info.memoCount > 0) parts.push(`${info.memoCount} 条卡片`);
    if (info.attachmentBytes > 0) parts.push(`附件占用 ${formatBytes(info.attachmentBytes)}`);
    return {
      hasData: true,
      summary: parts.join('，'),
      sizeBytes: info.attachmentBytes,
    };
  },
  clearLocalData: async () => {
    const res = await api.flomoClearLocalData();
    const state = useAppStore.getState();
    state.setFlomoMemos([]);
    state.setFlomoTags([]);
    state.setFlomoStats({
      totalMemos: 0,
      totalTags: 0,
      lastSyncedAt: null,
      latestMemoAt: null,
    });
    const parts: string[] = [];
    if (res.removedMemos > 0) parts.push(`已清理 ${res.removedMemos} 条卡片`);
    if (res.reclaimedBytes > 0) parts.push(`释放 ${formatBytes(res.reclaimedBytes)}`);
    return parts.length > 0 ? parts.join('，') : '已清理 flomo 卡片本地数据';
  },
};
