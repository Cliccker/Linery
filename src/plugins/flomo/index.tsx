import { PanelRight } from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import type { LineryPlugin } from '../types';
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
};
