import { useMemo, useState } from 'react';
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
import { extractOutline } from '../../lib/markdown';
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
}

export function LeftSidebar({
  onOpenWorkspace,
  onOpenSingleFile,
  onSelectFile,
  onCreateFile,
  onCreateFolder,
  onRenameEntry,
  onDeleteEntry,
  onJumpHeading,
}: LeftSidebarProps) {
  const workspace = useAppStore((s) => s.workspace);
  const currentFilePath = useAppStore((s) => s.currentFilePath);
  const markdown = useAppStore((s) => s.markdown);
  const leftSidebarOpen = useAppStore((s) => s.leftSidebarOpen);
  const leftSidebarTab = useAppStore((s) => s.leftSidebarTab);
  const focusMode = useAppStore((s) => s.focusMode);
  const setLeftSidebarTab = useAppStore((s) => s.setLeftSidebarTab);

  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [creatingKind, setCreatingKind] = useState<'file' | 'folder' | null>(null);
  const [creatingParentDir, setCreatingParentDir] = useState<string | null>(null);
  const [creatingName, setCreatingName] = useState('');
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renamingValue, setRenamingValue] = useState('');

  const outline = useMemo(() => extractOutline(markdown), [markdown]);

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
          style={{ paddingLeft: `${10 + depth * 14}px` }}
          className={`group flex items-center gap-1.5 pr-2 py-1 rounded-md text-[13px] cursor-pointer transition-colors ${
            isActive
              ? 'bg-[var(--bg-active)] text-[var(--ink-primary)] font-medium'
              : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]'
          }`}
          onClick={() => {
            if (isRenaming) return;
            if (node.isDir) toggleDir(node.path);
            else onSelectFile(node.path);
          }}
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

          {isRenaming ? (
            <input
              autoFocus
              value={renamingValue}
              onChange={(e) => setRenamingValue(e.target.value)}
              onBlur={handleRenameSubmit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleRenameSubmit();
                if (e.key === 'Escape') setRenamingPath(null);
              }}
              onClick={(e) => e.stopPropagation()}
              className="flex-1 min-w-0 px-1 py-0.5 text-[12.5px] bg-[var(--bg-elevated)] border border-[var(--accent)] rounded text-[var(--ink-primary)]"
            />
          ) : (
            <span className="flex-1 min-w-0 truncate">{node.name}</span>
          )}

          {!isRenaming && (
            <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
              {node.isDir && (
                <button
                  type="button"
                  title="在此文件夹内新建文档"
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpandedDirs((prev) => ({ ...prev, [node.path]: true }));
                    setCreatingParentDir(node.path);
                    setCreatingKind('file');
                    setCreatingName('');
                  }}
                  className="p-0.5 rounded hover:bg-[var(--bg-active)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
                >
                  <FilePlus2 className="w-3 h-3" />
                </button>
              )}
              <button
                type="button"
                title="重命名"
                onClick={(e) => {
                  e.stopPropagation();
                  setRenamingPath(node.path);
                  setRenamingValue(node.name);
                }}
                className="p-0.5 rounded hover:bg-[var(--bg-active)] text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              >
                <Pencil className="w-3 h-3" />
              </button>
              <button
                type="button"
                title="删除"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteEntry(node.path, node.name);
                }}
                className="p-0.5 rounded hover:bg-[var(--bg-active)] text-[var(--ink-muted)] hover:text-[var(--danger)]"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>

        {node.isDir && isExpanded && (
          <div>
            {creatingKind && creatingParentDir === node.path && (
              <div style={{ paddingLeft: `${24 + depth * 14}px` }} className="pr-2 py-1">
                <input
                  autoFocus
                  placeholder="文档名 (如 随笔.md)"
                  value={creatingName}
                  onChange={(e) => setCreatingName(e.target.value)}
                  onBlur={handleCreateSubmit}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCreateSubmit();
                    if (e.key === 'Escape') {
                      setCreatingKind(null);
                      setCreatingParentDir(null);
                      setCreatingName('');
                    }
                  }}
                  className="w-full px-2 py-1 text-[12.5px] rounded-md bg-[var(--bg-elevated)] border border-[var(--accent)] text-[var(--ink-primary)]"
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
      {/* Tabs */}
      <div className="flex items-center justify-between px-2.5 py-2 border-b border-[var(--border-hairline)]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setLeftSidebarTab('files')}
            className={`px-2 py-1 rounded-md text-[12px] font-medium transition-colors ${
              leftSidebarTab === 'files'
                ? 'bg-[var(--bg-active)] text-[var(--ink-primary)]'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            文档
          </button>
          <button
            type="button"
            onClick={() => setLeftSidebarTab('outline')}
            className={`flex items-center gap-1 px-2 py-1 rounded-md text-[12px] font-medium transition-colors ${
              leftSidebarTab === 'outline'
                ? 'bg-[var(--bg-active)] text-[var(--ink-primary)]'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <ListTree className="w-3.5 h-3.5" />
            <span>大纲</span>
          </button>
        </div>

        {leftSidebarTab === 'files' && workspace && (
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              title="新建 Markdown 文档"
              onClick={() => {
                setCreatingParentDir(workspace.rootPath);
                setCreatingKind('file');
                setCreatingName('');
              }}
              className="p-1 rounded hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              title="新建文件夹"
              onClick={() => {
                setCreatingParentDir(workspace.rootPath);
                setCreatingKind('folder');
                setCreatingName('');
              }}
              className="p-1 rounded hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Body */}
      {leftSidebarTab === 'files' ? (
        <div className="fh-scroll flex-1 overflow-y-auto px-1.5 py-2">
          {workspace ? (
            <>
              <div className="px-2 pb-1.5 mb-1 flex items-center justify-between text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">
                <span className="truncate">{workspace.rootName}</span>
                <button
                  type="button"
                  onClick={onOpenWorkspace}
                  className="text-[11px] normal-case hover:text-[var(--accent)]"
                >
                  切换
                </button>
              </div>

              {creatingKind && creatingParentDir === workspace.rootPath && (
                <div className="px-2 pb-2">
                  <input
                    autoFocus
                    placeholder={creatingKind === 'file' ? '文档名 (如 随笔.md)' : '文件夹名称'}
                    value={creatingName}
                    onChange={(e) => setCreatingName(e.target.value)}
                    onBlur={handleCreateSubmit}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCreateSubmit();
                      if (e.key === 'Escape') {
                        setCreatingKind(null);
                        setCreatingName('');
                      }
                    }}
                    className="w-full px-2 py-1 text-[12.5px] rounded-md bg-[var(--bg-elevated)] border border-[var(--accent)] text-[var(--ink-primary)]"
                  />
                </div>
              )}

              {workspace.tree.length > 0 ? (
                workspace.tree.map((node) => renderNode(node, 0))
              ) : (
                <p className="px-2.5 py-6 text-center text-[12px] text-[var(--ink-muted)]">
                  当前目录暂无 Markdown 文档
                </p>
              )}
            </>
          ) : (
            <div className="px-3 py-8 flex flex-col items-center text-center gap-3">
              <FolderOpen className="w-7 h-7 text-[var(--ink-muted)] stroke-[1.5]" />
              <p className="text-[12.5px] text-[var(--ink-secondary)] leading-relaxed">
                打开一个本地文件夹作为写作工作区，或直接打开单个 Markdown 文档。
              </p>
              <div className="flex flex-col gap-1.5 w-full">
                <button
                  type="button"
                  onClick={onOpenWorkspace}
                  className="w-full py-1.5 px-3 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-[12.5px] font-medium transition-colors"
                >
                  打开文件夹
                </button>
                <button
                  type="button"
                  onClick={onOpenSingleFile}
                  className="w-full py-1.5 px-3 rounded-md border border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] text-[var(--ink-primary)] text-[12.5px] transition-colors"
                >
                  打开单个文件
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="fh-scroll flex-1 overflow-y-auto px-2 py-2">
          {outline.length > 0 ? (
            <nav aria-label="文档大纲" className="flex flex-col gap-0.5">
              {outline.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onJumpHeading(item.text, item.line)}
                  style={{ paddingLeft: `${8 + (item.level - 1) * 12}px` }}
                  className="text-left py-1 pr-2 rounded-md text-[12.5px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)] truncate transition-colors"
                >
                  {item.text}
                </button>
              ))}
            </nav>
          ) : (
            <p className="px-2 py-8 text-center text-[12px] text-[var(--ink-muted)]">
              当前文档暂无标题大纲
            </p>
          )}
        </div>
      )}
    </aside>
  );
}
