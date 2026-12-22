import { PanelRight } from 'lucide-react';
import { api } from '../../lib/tauri';
import { useAppStore } from '../../stores/useAppStore';
import type { LineryPlugin } from '../types';
import { FlomoSidebar } from './FlomoSidebar';
import { FlomoPluginSettings } from './FlomoPluginSettings';
import { FlomoComposerModal } from './FlomoComposerModal';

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

function FlomoTopbarButton() {
  const rightSidebarOpen = useAppStore((s) => s.rightSidebarOpen);
  const toggleRightSidebar = useAppStore((s) => s.toggleRightSidebar);

  return (
    <button
      type="button"
      onClick={toggleRightSidebar}
      title="切换 flomo 侧栏 (Ctrl+Shift+F)"
      aria-label="切换 flomo 侧栏"
      className={`flex items-center gap-1 px-2 py-1 rounded-md text-[12px] transition-colors ${
        rightSidebarOpen
          ? 'text-[var(--accent)] bg-[var(--accent-soft)]'
          : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]'
      }`}
    >
      <PanelRight className="w-4 h-4" />
      <span className="hidden md:inline">flomo</span>
    </button>
  );
}

export const flomoPlugin: LineryPlugin = {
  id: 'flomo',
  name: 'flomo 卡片',
  description:
    '接入 flomo 卡片：支持导入导出包、本地中文全文检索、云端增量同步、选中文本快速写入，以及卡片编辑与 #标签 渲染。',
  version: '0.2.0',
  defaultEnabled: false,
  TopbarButton: FlomoTopbarButton,
  RightSidebar: FlomoSidebar,
  SettingsSection: FlomoPluginSettings,
  OverlayModals: FlomoComposerModal,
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
