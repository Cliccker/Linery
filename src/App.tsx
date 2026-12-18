import { useCallback, useEffect, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import { confirm, open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { useAppStore } from './stores/useAppStore';
import { api, extractErrorMessage } from './lib/tauri';
import { Topbar } from './components/Topbar';
import { LeftSidebar } from './components/Sidebar/LeftSidebar';
import { EditorContainer, type EditorHandle } from './components/Editor/EditorContainer';
import { FlomoSidebar } from './components/Flomo/FlomoSidebar';
import { FlomoSettingsModal } from './components/Flomo/FlomoSettingsModal';
import { ExportDialog } from './components/Export/ExportDialog';
import { QuickSwitcher } from './components/QuickSwitcher';
import { StatusBar } from './components/StatusBar';

export default function App() {
  const workspace = useAppStore((s) => s.workspace);
  const currentFilePath = useAppStore((s) => s.currentFilePath);
  const currentFileName = useAppStore((s) => s.currentFileName);
  const markdown = useAppStore((s) => s.markdown);
  const isDirty = useAppStore((s) => s.isDirty);
  const fontPreset = useAppStore((s) => s.fontPreset);
  const toast = useAppStore((s) => s.toast);

  const setWorkspace = useAppStore((s) => s.setWorkspace);
  const loadDocument = useAppStore((s) => s.loadDocument);
  const markSaved = useAppStore((s) => s.markSaved);
  const setSaving = useAppStore((s) => s.setSaving);
  const toggleMode = useAppStore((s) => s.toggleMode);
  const toggleLeftSidebar = useAppStore((s) => s.toggleLeftSidebar);
  const toggleRightSidebar = useAppStore((s) => s.toggleRightSidebar);
  const toggleFocusMode = useAppStore((s) => s.toggleFocusMode);
  const setFocusMode = useAppStore((s) => s.setFocusMode);
  const setExportModalOpen = useAppStore((s) => s.setExportModalOpen);
  const setQuickSwitcherOpen = useAppStore((s) => s.setQuickSwitcherOpen);
  const showToast = useAppStore((s) => s.showToast);

  const editorRef = useRef<EditorHandle | null>(null);

  const refreshWorkspace = useCallback(
    async (rootPath: string) => {
      try {
        const snap = await api.openWorkspace(rootPath);
        setWorkspace(snap);
      } catch (err) {
        showToast(extractErrorMessage(err), 'error');
      }
    },
    [setWorkspace, showToast]
  );

  const handleSave = useCallback(async () => {
    const state = useAppStore.getState();
    let targetPath = state.currentFilePath;
    let targetName = state.currentFileName;

    if (!targetPath) {
      const picked = await saveDialog({
        title: '保存 Markdown 文档',
        defaultPath: state.currentFileName || '未命名草稿.md',
        filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],
      });
      if (!picked) return;
      targetPath = picked;
      const parts = picked.replace(/\\/g, '/').split('/');
      targetName = parts[parts.length - 1] || '未命名草稿.md';
    }

    setSaving(true);
    try {
      await api.writeDocument(targetPath, state.markdown);
      markSaved(targetPath, targetName);
      if (state.workspace && targetPath.startsWith(state.workspace.rootPath)) {
        refreshWorkspace(state.workspace.rootPath);
      }
    } catch (err) {
      setSaving(false);
      showToast(`保存失败：${extractErrorMessage(err)}`, 'error');
    }
  }, [markSaved, refreshWorkspace, setSaving, showToast]);

  const handleOpenWorkspace = useCallback(async () => {
    const picked = await openDialog({
      title: '选择本地文件夹工作区',
      directory: true,
      multiple: false,
    });
    if (!picked || typeof picked !== 'string') return;
    await refreshWorkspace(picked);
  }, [refreshWorkspace]);

  const handleSelectFile = useCallback(
    async (path: string) => {
      const state = useAppStore.getState();
      if (state.isDirty && state.currentFilePath) {
        await handleSave();
      }
      try {
        const doc = await api.readDocument(path);
        loadDocument(doc.path, doc.name, doc.content);
      } catch (err) {
        showToast(`无法打开文件：${extractErrorMessage(err)}`, 'error');
      }
    },
    [handleSave, loadDocument, showToast]
  );

  const handleOpenSingleFile = useCallback(async () => {
    const picked = await openDialog({
      title: '打开 Markdown 文件',
      multiple: false,
      filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }],
    });
    if (!picked || typeof picked !== 'string') return;
    await handleSelectFile(picked);
  }, [handleSelectFile]);

  const handleNewDraft = useCallback(async () => {
    const state = useAppStore.getState();
    if (state.isDirty && state.currentFilePath) {
      await handleSave();
    }
    loadDocument(null, '未命名草稿.md', '# \n\n');
    setTimeout(() => editorRef.current?.focus(), 60);
  }, [handleSave, loadDocument]);

  const handleCreateFile = useCallback(
    async (parentDir: string, name: string) => {
      try {
        const doc = await api.createFile(parentDir, name);
        loadDocument(doc.path, doc.name, doc.content);
        if (workspace) await refreshWorkspace(workspace.rootPath);
      } catch (err) {
        showToast(extractErrorMessage(err), 'error');
      }
    },
    [loadDocument, refreshWorkspace, showToast, workspace]
  );

  const handleCreateFolder = useCallback(
    async (parentDir: string, name: string) => {
      try {
        await api.createFolder(parentDir, name);
        if (workspace) await refreshWorkspace(workspace.rootPath);
      } catch (err) {
        showToast(extractErrorMessage(err), 'error');
      }
    },
    [refreshWorkspace, showToast, workspace]
  );

  const handleRenameEntry = useCallback(
    async (oldPath: string, newName: string) => {
      try {
        const newPath = await api.renameEntry(oldPath, newName);
        if (currentFilePath === oldPath) {
          markSaved(newPath, newName);
        }
        if (workspace) await refreshWorkspace(workspace.rootPath);
      } catch (err) {
        showToast(extractErrorMessage(err), 'error');
      }
    },
    [currentFilePath, markSaved, refreshWorkspace, showToast, workspace]
  );

  const handleDeleteEntry = useCallback(
    async (path: string, name: string) => {
      const ok = await confirm(`确定要删除「${name}」吗？此操作不可撤销。`, {
        title: '确认删除',
        kind: 'warning',
      });
      if (!ok) return;
      try {
        await api.deleteEntry(path);
        if (currentFilePath === path) {
          loadDocument(null, '未命名草稿.md', '');
        }
        if (workspace) await refreshWorkspace(workspace.rootPath);
        showToast(`已删除 ${name}`, 'info');
      } catch (err) {
        showToast(extractErrorMessage(err), 'error');
      }
    },
    [currentFilePath, loadDocument, refreshWorkspace, showToast, workspace]
  );

  // Restore last workspace on startup
  useEffect(() => {
    api
      .getSettings()
      .then((settings) => {
        if (settings.last_workspace) {
          refreshWorkspace(settings.last_workspace);
        }
      })
      .catch(() => {});
  }, [refreshWorkspace]);

  // Listen for external workspace filesystem events
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    listen('workspace:changed', () => {
      const ws = useAppStore.getState().workspace;
      if (ws) refreshWorkspace(ws.rootPath);
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [refreshWorkspace]);

  // Debounced auto-save for opened local files
  useEffect(() => {
    if (!isDirty || !currentFilePath) return;
    const timer = window.setTimeout(() => {
      handleSave();
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [isDirty, markdown, currentFilePath, handleSave]);

  // Progressive fallback for <dialog closedby="any">
  useEffect(() => {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    let pressedOutside = false;
    const isOutside = (e: PointerEvent, dialog: HTMLDialogElement) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };
    const onDown = (e: PointerEvent) => {
      const d = (e.target as HTMLElement | null)?.closest('dialog[closedby="any"]') as
        | HTMLDialogElement
        | null;
      pressedOutside = d ? isOutside(e, d) : false;
    };
    const onUp = (e: PointerEvent) => {
      const d = (e.target as HTMLElement | null)?.closest('dialog[closedby="any"]') as
        | HTMLDialogElement
        | null;
      if (d && pressedOutside && isOutside(e, d)) d.close();
      pressedOutside = false;
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('pointerup', onUp);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('pointerup', onUp);
    };
  }, []);

  // Global keyboard shortcuts matching Design.md
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key === '/') {
        e.preventDefault();
        toggleMode();
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave();
      } else if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        handleNewDraft();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        handleOpenWorkspace();
      } else if (mod && !e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        handleOpenSingleFile();
      } else if (mod && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setQuickSwitcherOpen(true);
      } else if (mod && e.key === '\\') {
        e.preventDefault();
        toggleLeftSidebar();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleRightSidebar();
      } else if (mod && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setExportModalOpen(true);
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        toggleFocusMode();
      } else if (e.key === 'Escape' && useAppStore.getState().focusMode) {
        setFocusMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleNewDraft,
    handleOpenSingleFile,
    handleOpenWorkspace,
    handleSave,
    setExportModalOpen,
    setFocusMode,
    setQuickSwitcherOpen,
    toggleFocusMode,
    toggleLeftSidebar,
    toggleMode,
    toggleRightSidebar,
  ]);

  // Update window title subtly
  useEffect(() => {
    document.title = `${isDirty ? '● ' : ''}${currentFileName} — FullHouse`;
  }, [currentFileName, isDirty]);

  return (
    <div
      data-font={fontPreset}
      className="h-screen w-screen flex flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
    >
      <Topbar onOpenWorkspace={handleOpenWorkspace} onSave={handleSave} />

      <div className="flex-1 min-h-0 flex overflow-hidden">
        <LeftSidebar
          onOpenWorkspace={handleOpenWorkspace}
          onOpenSingleFile={handleOpenSingleFile}
          onSelectFile={handleSelectFile}
          onCreateFile={handleCreateFile}
          onCreateFolder={handleCreateFolder}
          onRenameEntry={handleRenameEntry}
          onDeleteEntry={handleDeleteEntry}
          onJumpHeading={(text, line) => editorRef.current?.scrollToHeading(text, line)}
        />

        <EditorContainer ref={editorRef} />

        <FlomoSidebar
          onInsertMarkdown={(md) => editorRef.current?.insertMarkdown(md)}
        />
      </div>

      <StatusBar />

      {/* Modals */}
      <ExportDialog />
      <FlomoSettingsModal />
      <QuickSwitcher onSelectFile={handleSelectFile} />

      {/* Subtle Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-10 right-4 z-50 max-w-sm px-3.5 py-2 rounded-lg text-[12.5px] shadow-md border ${
            toast.kind === 'error'
              ? 'bg-[var(--bg-elevated)] border-[var(--danger)] text-[var(--danger)]'
              : toast.kind === 'success'
              ? 'bg-[var(--bg-elevated)] border-[var(--sage)] text-[var(--sage)]'
              : 'bg-[var(--bg-elevated)] border-[var(--border-strong)] text-[var(--ink-primary)]'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
