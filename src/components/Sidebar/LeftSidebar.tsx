import { Suspense, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  ListTree,
  Pencil,
  Trash2,
} from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import { getEnabledPlugins } from '../../plugins/registry';
import { extractOutline } from '../../lib/markdown';
import { Button, IconButton, SegmentedControl, type SegmentedOption } from '../ui';
import type { FileTreeNode } from '../../types';

interface LeftSidebarProps {
  onOpenWorkspace: () => void;
  onOpenSingleFile: () => void;
  onSelectFile: (path: string) => void;
  onCreateFile: (parentDir: string, name: string) => Promise<void>;
  onCreateFolder: (parentDir: string, name: string) => Promise<void>;
  onRenameEntry: (oldPath: string, newName: string) => Promise<void>;
  onDeleteEntry: (path: string, name: string) => Promise<void>;
  onJumpHeading: (text: string, line: number) => void;
  onSaveDocument: () => Promise<boolean>;
}

const DEFAULT_SIDEBAR_TABS: SegmentedOption<string>[] = [
  { id: 'files', label: '文档' },
  {
    id: 'outline',
    label: (
      <>
        <ListTree className="w-3.5 h-3.5" aria-hidden="true" />
        <span>大纲</span>
      </>
    ),
  },
];

export function LeftSidebar({
  onOpenWorkspace,
  onOpenSingleFile,
  onSelectFile,
  onCreateFile,
  onCreateFolder,
  onRenameEntry,
  onDeleteEntry,
  onJumpHeading,
  onSaveDocument,
}: LeftSidebarProps) {
  const workspace = useAppStore((s) => s.workspace);
  const currentFilePath = useAppStore((s) => s.currentFilePath);
  const markdown = useAppStore((s) => s.markdown);
  const leftSidebarOpen = useAppStore((s) => s.leftSidebarOpen);
  const leftSidebarTab = useAppStore((s) => s.leftSidebarTab);
  const enabledPlugins = useAppStore((s) => s.enabledPlugins);
  const focusMode = useAppStore((s) => s.focusMode);
  const setLeftSidebarTab = useAppStore((s) => s.setLeftSidebarTab);

  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [creatingKind, setCreatingKind] = useState<'file' | 'folder' | null>(null);
  const [creatingParentDir, setCreatingParentDir] = useState<string | null>(null);
  const [creatingName, setCreatingName] = useState('');
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renamingValue, setRenamingValue] = useState('');

  const outline = useMemo(() => extractOutline(markdown), [markdown]);
  const pluginTabs = useMemo(
    () =>
      getEnabledPlugins(enabledPlugins).flatMap((p) =>
        p.leftSidebarTab ? [p.leftSidebarTab] : []
      ),
    [enabledPlugins]
  );

  const activePluginTab = pluginTabs.find((t) => t.id === leftSidebarTab) ?? null;
  const activeTab =
    leftSidebarTab === 'files' || leftSidebarTab === 'outline' || activePluginTab
      ? leftSidebarTab
      : 'files';

  const sidebarTabs = useMemo<SegmentedOption<string>[]>(() => {
    if (pluginTabs.length === 0) return DEFAULT_SIDEBAR_TABS;
    return [
      { id: 'files', label: '文档' },
      { id: 'outline', label: '大纲' },
      ...pluginTabs.map((t) => ({
        id: t.id,
        label: t.label,
        title: t.title,
        ariaLabel: t.title ?? t.label,
      })),
    ];
  }, [pluginTabs]);

  if (!leftSidebarOpen || focusMode) return null;

  const toggleDir = (path: string) => {
    setExpandedDirs((prev) => ({ ...prev, [path]: !(prev[path] ?? true) }));
  };

  const handleCreateSubmit = async () => {
    const targetDir = creatingParentDir || workspace?.rootPath;
    if (!targetDir || !creatingKind || !creatingName.trim()) {
      setCreatingKind(null);
      setCreatingParentDir(null);
      setCreatingName('');
      return;
    }
    if (creatingKind === 'file') {
      await onCreateFile(targetDir, creatingName.trim());
    } else {
      await onCreateFolder(targetDir, creatingName.trim());
    }
    setCreatingKind(null);
    setCreatingParentDir(null);
    setCreatingName('');
  };

  const handleRenameSubmit = async () => {
    if (!renamingPath || !renamingValue.trim()) {
      setRenamingPath(null);
      return;
    }
    await onRenameEntry(renamingPath, renamingValue.trim());
    setRenamingPath(null);
  };

  const renderNode = (node: FileTreeNode, depth: number) => {
    const isExpanded = expandedDirs[node.path] ?? true;
    const isActive = !node.isDir && currentFilePath === node.path;
    const isRenaming = renamingPath === node.path;

    return (
      <div key={node.path}>
        <div
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          className={`group flex items-center gap-1 pr-1.5 py-0.5 rounded-md text-[13px] transition-colors ${
            isActive
              ? 'bg-[var(--bg-active)] text-[var(--ink-primary)] font-medium'
              : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]'
          }`}
        >
          {isRenaming ? (
            <div className="flex-1 min-w-0 flex items-center gap-1.5 py-0.5">
              {node.isDir ? (
                <Folder className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" />
              ) : (
                <FileText className="w-3.5 h-3.5 shrink-0 text-[var(--accent)]" />
              )}
              <input
                autoFocus
                value={renamingValue}
                onChange={(e) => setRenamingValue(e.target.value)}
                onBlur={handleRenameSubmit}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === 'Enter') handleRenameSubmit();
                  if (e.key === 'Escape') setRenamingPath(null);
                }}
                aria-label={`重命名 ${node.name}`}
                className="ln-input flex-1 min-w-0 px-1.5 py-0.5 text-[12.5px]"
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (node.isDir) toggleDir(node.path);
                else onSelectFile(node.path);
              }}
              aria-expanded={node.isDir ? isExpanded : undefined}
              aria-current={isActive ? 'page' : undefined}
              className="flex-1 min-w-0 flex items-center gap-1.5 py-0.5 text-left rounded cursor-pointer bg-transparent border-0 text-inherit"
            >
              {node.isDir ? (
                <>
                  {isExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" />
                  )}
                  <Folder className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" />
                </>
              ) : (
                <>
                  <span className="w-3.5 shrink-0" />
                  <FileText
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isActive ? 'text-[var(--accent)]' : 'text-[var(--ink-muted)]'
                    }`}
                  />
                </>
              )}
              <span className="flex-1 min-w-0 truncate">{node.name}</span>
            </button>
          )}

          {!isRenaming && (
            <div className="ln-hover-actions flex items-center gap-0.5 shrink-0">
              {node.isDir && (
                <IconButton
                  title="新建文档"
                  aria-label={`在 ${node.name} 中新建文档`}
                  onClick={() => {
                    setExpandedDirs((prev) => ({ ...prev, [node.path]: true }));
                    setCreatingParentDir(node.path);
                    setCreatingKind('file');
                    setCreatingName('');
                  }}
                  className="p-0.5 rounded"
                >
                  <FilePlus2 className="w-3 h-3" />
                </IconButton>
              )}
              <IconButton
                title="重命名"
                aria-label={`重命名 ${node.name}`}
                onClick={() => {
                  setRenamingPath(node.path);
                  setRenamingValue(node.name);
                }}
                className="p-0.5 rounded"
              >
                <Pencil className="w-3 h-3" />
              </IconButton>
              <IconButton
                tone="danger"
                title="删除"
                aria-label={`删除 ${node.name}`}
                onClick={() => onDeleteEntry(node.path, node.name)}
                className="p-0.5 rounded"
              >
                <Trash2 className="w-3 h-3" />
              </IconButton>
            </div>
          )}
        </div>

        {node.isDir && isExpanded && (
          <div>
            {creatingKind && creatingParentDir === node.path && (
              <div style={{ paddingLeft: `${24 + depth * 14}px` }} className="pr-2 py-1">
                <input
                  autoFocus
                  aria-label="新建文档名称"
                  placeholder="文档名（如 随笔.md）"
                  value={creatingName}
                  onChange={(e) => setCreatingName(e.target.value)}
                  onBlur={handleCreateSubmit}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === 'Enter') handleCreateSubmit();
                    if (e.key === 'Escape') {
                      setCreatingKind(null);
                      setCreatingParentDir(null);
                      setCreatingName('');
                    }
                  }}
                  className="ln-input w-full px-2 py-1 text-[12.5px]"
                />
              </div>
            )}
            {node.children?.map((child) => renderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside className="w-[244px] shrink-0 h-full flex flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)] select-none">
      {/* Tabs (凹轨 + 凸起滑块) */}
      <div className="flex items-center justify-between gap-1.5 px-2.5 py-2 border-b border-[var(--border-hairline)]">
        <SegmentedControl
          value={activeTab}
          onChange={setLeftSidebarTab}
          options={sidebarTabs}
          ariaLabel="左侧栏视图"
          itemClassName={
            pluginTabs.length > 0
              ? 'px-2 py-1 text-[12px] whitespace-nowrap'
              : 'px-2 py-1 text-[12px]'
          }
        />

        {activeTab === 'files' && workspace && (
          <div className="flex items-center gap-0.5 shrink-0">
            <IconButton
              tactile
              title="新建文档"
              aria-label="新建文档"
              onClick={() => {
                setCreatingParentDir(workspace.rootPath);
                setCreatingKind('file');
                setCreatingName('');
              }}
              className="w-6 h-6 rounded-md"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
            </IconButton>
            <IconButton
              tactile
              title="新建文件夹"
              aria-label="新建文件夹"
              onClick={() => {
                setCreatingParentDir(workspace.rootPath);
                setCreatingKind('folder');
                setCreatingName('');
              }}
              className="w-6 h-6 rounded-md"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </IconButton>
          </div>
        )}

        {activePluginTab?.HeaderActions && (
          <div className="flex items-center gap-0.5 shrink-0">
            <Suspense fallback={null}>
              <activePluginTab.HeaderActions onSaveDocument={onSaveDocument} />
            </Suspense>
          </div>
        )}
      </div>

      {/* Body */}
      {activeTab === 'files' ? (
        <div className="ln-scroll flex-1 overflow-y-auto px-1.5 py-2">
          {workspace ? (
            <>
              <div className="px-2 pb-1.5 mb-1 flex items-center justify-between text-[11px] uppercase tracking-wider text-[var(--ink-secondary)]">
                <span className="truncate">{workspace.rootName}</span>
                <button
                  type="button"
                  onClick={onOpenWorkspace}
                  title="切换工作区"
                  className="text-[11px] normal-case text-[var(--ink-secondary)] hover:text-[var(--accent)] transition-colors cursor-pointer"
                >
                  切换工作区
                </button>
              </div>

              {creatingKind && creatingParentDir === workspace.rootPath && (
                <div className="px-2 pb-2">
                  <input
                    autoFocus
                    aria-label={creatingKind === 'file' ? '新建文档名称' : '新建文件夹名称'}
                    placeholder={creatingKind === 'file' ? '文档名（如 随笔.md）' : '文件夹名称'}
                    value={creatingName}
                    onChange={(e) => setCreatingName(e.target.value)}
                    onBlur={handleCreateSubmit}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      if (e.key === 'Enter') handleCreateSubmit();
                      if (e.key === 'Escape') {
                        setCreatingKind(null);
                        setCreatingName('');
                      }
                    }}
                    className="ln-input w-full px-2 py-1 text-[12.5px]"
                  />
                </div>
              )}

              {workspace.tree.length > 0 ? (
                workspace.tree.map((node) => renderNode(node, 0))
              ) : (
                <p className="px-2.5 py-6 text-center text-[12px] text-[var(--ink-secondary)]">
                  当前文件夹暂无文档
                </p>
              )}
            </>
          ) : (
            <div className="px-3 py-8 flex flex-col items-center text-center gap-3">
              <FolderOpen className="w-7 h-7 text-[var(--ink-muted)] stroke-[1.5]" />
              <p className="text-[12.5px] text-[var(--ink-secondary)] leading-relaxed">
                打开本地文件夹作为工作区，或直接打开单个文档。
              </p>
              <div className="flex flex-col gap-2 w-full">
                <Button variant="primary" size="sm" onClick={onOpenWorkspace} className="w-full">
                  打开工作区
                </Button>
                <Button variant="default" size="sm" onClick={onOpenSingleFile} className="w-full">
                  打开文档
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : activeTab === 'outline' ? (
        <div className="ln-scroll flex-1 overflow-y-auto px-2 py-2">
          {outline.length > 0 ? (
            <nav aria-label="文档大纲" className="flex flex-col gap-0.5">
              {outline.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onJumpHeading(item.text, item.line)}
                  style={{ paddingLeft: `${8 + (item.level - 1) * 12}px` }}
                  className="text-left py-1 pr-2 rounded-md text-[12.5px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] truncate transition-colors cursor-pointer"
                >
                  {item.text}
                </button>
              ))}
            </nav>
          ) : (
            <p className="px-2 py-8 text-center text-[12px] text-[var(--ink-secondary)]">
              当前文档暂无标题大纲
            </p>
          )}
        </div>
      ) : activePluginTab ? (
        <Suspense fallback={null}>
          <activePluginTab.Panel onSaveDocument={onSaveDocument} />
        </Suspense>
      ) : null}
    </aside>
  );
}
