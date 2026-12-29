import { lazy } from 'react';
import { BookmarkPlus, Check, History } from 'lucide-react';
import { api } from '../../lib/tauri';
import { useAppStore } from '../../stores/useAppStore';
import { IconButton } from '../../components/ui';
import type { EditorCenterOverlayProps, LineryPlugin } from '../types';
import { formatHistoryBytes } from './historyModel';
import { useHistoryStore } from './useHistoryStore';

const LazyHistoryHeaderActions = lazy(() =>
  import('./HistoryTimelinePanel').then((m) => ({ default: m.HistoryHeaderActions }))
);
const LazyHistoryTimelinePanel = lazy(() =>
  import('./HistoryTimelinePanel').then((m) => ({ default: m.HistoryTimelinePanel }))
);
const LazyHistoryPreviewOverlay = lazy(() =>
  import('./HistoryPreviewOverlay').then((m) => ({ default: m.HistoryPreviewOverlay }))
);
const LazyHistoryPluginSettings = lazy(() =>
  import('./HistoryPluginSettings').then((m) => ({ default: m.HistoryPluginSettings }))
);

function HistoryPreviewOverlaySlot(props: EditorCenterOverlayProps) {
  const selectedVersionId = useHistoryStore((s) => s.selectedVersionId);
  if (!selectedVersionId) return null;
  return <LazyHistoryPreviewOverlay {...props} />;
}

function toggleHistoryTimeline() {
  const state = useAppStore.getState();
  const isVisible =
    state.leftSidebarOpen && !state.focusMode && state.leftSidebarTab === 'history';
  if (isVisible) {
    state.setLeftSidebarTab('files');
    useHistoryStore.getState().closePreview();
  } else {
    state.revealLeftSidebarTab('history');
  }
}

function HistoryTopbarMenuItems({ onCloseMenu }: { onCloseMenu: () => void }) {
  const leftSidebarOpen = useAppStore((s) => s.leftSidebarOpen);
  const leftSidebarTab = useAppStore((s) => s.leftSidebarTab);
  const focusMode = useAppStore((s) => s.focusMode);
  const currentFilePath = useAppStore((s) => s.currentFilePath);
  const isVisible = leftSidebarOpen && !focusMode && leftSidebarTab === 'history';

  return (
    <>
      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={isVisible}
        onClick={() => {
          onCloseMenu();
          toggleHistoryTimeline();
        }}
        className="ln-menu-item"
      >
        <span className="flex items-center gap-2">
          <History className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
          <span>切换历史时间线</span>
        </span>
        <span className="flex items-center gap-1.5">
          {isVisible && (
            <Check className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
          )}
          <span className="text-[11px] text-[var(--ink-secondary)] font-mono">Ctrl+⇧+H</span>
        </span>
      </button>
      <button
        type="button"
        role="menuitem"
        disabled={!currentFilePath}
        onClick={() => {
          onCloseMenu();
          void useHistoryStore.getState().createManualVersion();
        }}
        className="ln-menu-item"
      >
        <span className="flex items-center gap-2">
          <BookmarkPlus className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
          <span>保存当前版本</span>
        </span>
        <span className="text-[11px] text-[var(--ink-secondary)] font-mono">Ctrl+Alt+S</span>
      </button>
    </>
  );
}

function HistoryStatusBarWidget() {
  const leftSidebarOpen = useAppStore((s) => s.leftSidebarOpen);
  const leftSidebarTab = useAppStore((s) => s.leftSidebarTab);
  const focusMode = useAppStore((s) => s.focusMode);
  const isVisible = leftSidebarOpen && !focusMode && leftSidebarTab === 'history';

  return (
    <IconButton
      onClick={toggleHistoryTimeline}
      tone={isVisible ? 'active' : 'neutral'}
      aria-pressed={isVisible}
      title="切换历史时间线 (Ctrl+Shift+H)"
      aria-label="切换历史时间线"
      className="px-1.5 py-0.5 text-[11.5px] rounded-md gap-1"
    >
      <History className="w-3 h-3" aria-hidden="true" />
      <span>版本历史</span>
    </IconButton>
  );
}

export const historyPlugin: LineryPlugin = {
  id: 'history',
  name: '版本管理',
  description:
    '自动按间隔归档本地文档历史快照，支持手动保存里程碑备注、左侧栏时间线浏览、中文词字级差异对比与安全恢复。',
  version: '0.1.0',
  defaultEnabled: false,
  Icon: History,
  shortcuts: [
    { keys: 'Ctrl / Cmd + Shift + H', desc: '切换历史时间线' },
    { keys: 'Ctrl / Cmd + Alt + S', desc: '手动保存当前版本' },
  ],
  TopbarMenuItems: HistoryTopbarMenuItems,
  StatusBarWidgets: HistoryStatusBarWidget,
  leftSidebarTab: {
    id: 'history',
    label: '历史',
    title: '版本历史 (Ctrl+Shift+H)',
    HeaderActions: LazyHistoryHeaderActions,
    Panel: LazyHistoryTimelinePanel,
  },
  EditorCenterOverlay: HistoryPreviewOverlaySlot,
  SettingsSection: LazyHistoryPluginSettings,
  hydrateSettings: (settings) => {
    useHistoryStore.getState().hydrateFromSettings(settings);
  },
  onEnable: () => {
    const s = useAppStore.getState();
    void useHistoryStore.getState().syncForLoadedDocument({
      path: s.currentFilePath,
      name: s.currentFileName,
      content: s.markdown,
      modifiedMs: s.lastKnownModifiedMs,
      isDirty: s.isDirty,
    });
  },
  onDisable: () => {
    const historyState = useHistoryStore.getState();
    historyState.closePreview();
    historyState.setComposerOpen(false);
    const appState = useAppStore.getState();
    if (appState.leftSidebarTab === 'history') {
      appState.setLeftSidebarTab('files');
    }
  },
  onDocumentLoaded: (doc) => {
    void useHistoryStore.getState().syncForLoadedDocument(doc);
  },
  onDocumentSaved: (doc) => {
    void useHistoryStore.getState().handleDocumentSaved(doc);
  },
  onEntryRenamed: (oldPath, newPath) => {
    useHistoryStore.getState().handleEntryRenamed(oldPath, newPath);
  },
  handleKeyDown: (e) => {
    if (e.key === 'Escape' && useHistoryStore.getState().selectedVersionId !== null) {
      e.preventDefault();
      useHistoryStore.getState().closePreview();
      return true;
    }
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'h') {
      e.preventDefault();
      toggleHistoryTimeline();
      return true;
    }
    if (mod && e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void useHistoryStore.getState().createManualVersion();
      return true;
    }
    return false;
  },
  getLocalDataInfo: async () => {
    const info = await api.historyGetLocalDataInfo();
    if (info.versionCount === 0 && info.totalBytes === 0) {
      return { hasData: false, summary: '暂无本地数据', sizeBytes: 0 };
    }
    return {
      hasData: true,
      summary: `${info.documentCount} 篇文档，共 ${info.versionCount} 个版本，占用 ${formatHistoryBytes(info.totalBytes)}`,
      sizeBytes: info.totalBytes,
    };
  },
  clearLocalData: async () => {
    useHistoryStore.getState().resetAllLocalState();
    const res = await api.historyClearLocalData();
    return res.removedVersions > 0
      ? `已清理 ${res.removedVersions} 个历史版本，释放 ${formatHistoryBytes(res.reclaimedBytes)}`
      : '已清理版本管理本地数据';
  },
};
