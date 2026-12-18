import {
  Code2,
  Download,
  Eye,
  FilePlus2,
  FolderOpen,
  Maximize2,
  Minimize2,
  PanelLeft,
  PanelRight,
  Save,
} from 'lucide-react';
import { useAppStore } from '../stores/useAppStore';

interface TopbarProps {
  onOpenWorkspace: () => void;
  onNewFile: () => void;
  onSave: () => void;
}

export function Topbar({ onOpenWorkspace, onNewFile, onSave }: TopbarProps) {
  const currentFileName = useAppStore((s) => s.currentFileName);
  const isDirty = useAppStore((s) => s.isDirty);
  const isSaving = useAppStore((s) => s.isSaving);
  const mode = useAppStore((s) => s.mode);
  const leftSidebarOpen = useAppStore((s) => s.leftSidebarOpen);
  const rightSidebarOpen = useAppStore((s) => s.rightSidebarOpen);
  const focusMode = useAppStore((s) => s.focusMode);
  const toggleLeftSidebar = useAppStore((s) => s.toggleLeftSidebar);
  const toggleRightSidebar = useAppStore((s) => s.toggleRightSidebar);
  const setMode = useAppStore((s) => s.setMode);
  const toggleFocusMode = useAppStore((s) => s.toggleFocusMode);
  const setExportModalOpen = useAppStore((s) => s.setExportModalOpen);

  return (
    <header
      className={`h-[42px] shrink-0 flex items-center justify-between px-3 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] select-none transition-opacity duration-200 ${
        focusMode ? 'opacity-0 hover:opacity-100' : 'opacity-100'
      }`}
    >
      {/* Left controls */}
      <div className="flex items-center gap-1 min-w-0">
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
        <button
          type="button"
          onClick={onOpenWorkspace}
          title="打开本地文件夹工作区 (Ctrl+Shift+O)"
          aria-label="打开本地文件夹工作区"
          className="p-1.5 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
        >
          <FolderOpen className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onNewFile}
          title="新建文档 (Ctrl+N)"
          aria-label="新建文档"
          className="flex items-center gap-1 px-2 py-1 rounded-md text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
        >
          <FilePlus2 className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">新建</span>
        </button>

        <div className="ml-2 flex items-center gap-2 min-w-0">
          <span className="text-[13px] font-medium text-[var(--ink-primary)] truncate max-w-[260px]">
            {currentFileName}
          </span>
          {isDirty && (
            <span
              title="有未保存改动"
              className="w-1.5 h-1.5 rounded-full bg-[var(--amber)] shrink-0"
            />
          )}
        </div>
      </div>

      {/* Center segmented mode switch */}
      <div
        role="group"
        aria-label="编辑模式切换"
        className="flex items-center p-0.5 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-hairline)]"
      >
        <button
          type="button"
          onClick={() => setMode('wysiwyg')}
          title="实时渲染模式 (Ctrl+/)"
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors ${
            mode === 'wysiwyg'
              ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] shadow-xs'
              : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
          }`}
        >
          <Eye className="w-3.5 h-3.5" />
          <span>实时渲染</span>
        </button>
        <button
          type="button"
          onClick={() => setMode('source')}
          title="纯源码模式 (Ctrl+/)"
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-medium transition-colors ${
            mode === 'source'
              ? 'bg-[var(--bg-elevated)] text-[var(--ink-primary)] shadow-xs'
              : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
          }`}
        >
          <Code2 className="w-3.5 h-3.5" />
          <span>源码</span>
        </button>
      </div>

      {/* Right actions */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onSave}
          disabled={isSaving}
          title="保存 (Ctrl+S)"
          aria-label="保存文档"
          className="flex items-center gap-1 px-2 py-1 rounded-md text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
        >
          <Save className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{isSaving ? '保存中…' : '保存'}</span>
        </button>

        <button
          type="button"
          onClick={() => setExportModalOpen(true)}
          title="Pandoc 导出 (Ctrl+E)"
          aria-label="Pandoc 导出"
          className="flex items-center gap-1 px-2 py-1 rounded-md text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">导出</span>
        </button>

        <button
          type="button"
          onClick={toggleFocusMode}
          title={focusMode ? '退出专注模式 (Esc)' : '专注模式 (Ctrl+Shift+J)'}
          aria-label="切换专注模式"
          className="p-1.5 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
        >
          {focusMode ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
        </button>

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
      </div>
    </header>
  );
}
