import { PanelRight } from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import type { FullHousePlugin } from '../types';
import { FlomoSidebar } from './FlomoSidebar';
import { FlomoPluginSettings } from './FlomoPluginSettings';
import { FlomoComposerModal } from './FlomoComposerModal';

function FlomoTopbarButton() {
  const rightSidebarOpen = useAppStore((s) => s.rightSidebarOpen);
  const toggleRightSidebar = useAppStore((s) => s.toggleRightSidebar);

  return (
    <button
      type="button"
      onClick={toggleRightSidebar}
      title="flomo 灵感卡片侧栏 (Ctrl+Shift+F)"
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

export const flomoPlugin: FullHousePlugin = {
  id: 'flomo',
  name: 'flomo 卡片笔记',
  description:
    '接入 flomo 卡片笔记：支持导出包导入、本地 FTS5 中文全文检索、MCP 增量同步、编辑器右键写入云端以及单条卡片编辑与 #标签 实时渲染。',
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
};
