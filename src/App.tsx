import { Suspense, lazy, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { confirm, open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import {
  clampEditorLineHeight,
  clampEditorPageWidth,
  useAppStore,
} from './stores/useAppStore';
import { api, extractErrorMessage, isConflictError } from './lib/tauri';
import {
  computeRenameRebase,
  ensureCanLeaveCurrentDocument,
  isSameOrChildPath,
  normalizePathForCompare,
  type UnsavedDraftChoice,
} from './lib/documentGuard';
import { APP_NAME } from './lib/appInfo';
import { WELCOME_MARKDOWN } from './lib/markdown';
import type { RecoverySnapshot } from './types';
import {
  buildRecoverySnapshot,
  DEFAULT_DRAFT_NAME,
  LAST_OPENED_FILE_SETTING_KEY,
  resolveStartupSession,
  SESSION_INITIALIZED_SETTING_KEY,
} from './lib/sessionRecovery';
import { Topbar } from './components/Topbar';
import { LeftSidebar } from './components/Sidebar/LeftSidebar';
import { EditorContainer, type EditorHandle } from './components/Editor/EditorContainer';
import type { InsertMarkdownOptions } from './components/Editor/types';
import { StatusBar } from './components/StatusBar';
import { Button, IconButton } from './components/ui';
import { BUILTIN_PLUGINS, getEnabledPlugins } from './plugins/registry';
import type { DocumentSaveSource } from './plugins/types';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

const ExportDialog = lazy(() =>
  import('./components/Export/ExportDialog').then((m) => ({ default: m.ExportDialog }))
);
const SettingsModal = lazy(() =>
  import('./components/Settings/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const UpdateDialog = lazy(() =>
  import('./components/Update/UpdateDialog').then((m) => ({ default: m.UpdateDialog }))
);
const UnsavedDraftDialog = lazy(() =>
  import('./components/UnsavedDraftDialog').then((m) => ({ default: m.UnsavedDraftDialog }))
);
const QuickSwitcher = lazy(() =>
  import('./components/QuickSwitcher').then((m) => ({ default: m.QuickSwitcher }))
);

function getRecoverySnapshotFingerprint(state: {
  currentFilePath: string | null;
  currentFileName: string;
  markdown: string;
  lastKnownModifiedMs: number | null;
}): string {
  return JSON.stringify([
    state.currentFilePath,
    state.currentFileName,
    state.lastKnownModifiedMs,
    state.markdown,
  ]);
}

export default function App() {
  const workspace = useAppStore((s) => s.workspace);
  const currentFilePath = useAppStore((s) => s.currentFilePath);
  const currentFileName = useAppStore((s) => s.currentFileName);
  const markdown = useAppStore((s) => s.markdown);
  const isDirty = useAppStore((s) => s.isDirty);
  const fontPreset = useAppStore((s) => s.fontPreset);
  const focusMode = useAppStore((s) => s.focusMode);
  const preferences = useAppStore((s) => s.preferences);
  const typographyDraft = useAppStore((s) => s.typographyDraft);
  const enabledPlugins = useAppStore((s) => s.enabledPlugins);
  const centerOverlayOwner = useAppStore((s) => s.centerOverlayOwner);
  const externalConflict = useAppStore((s) => s.externalConflict);
  const sessionHydrated = useAppStore((s) => s.sessionHydrated);
  const recoveryNotice = useAppStore((s) => s.recoveryNotice);
  const exportModalOpen = useAppStore((s) => s.exportModalOpen);
  const settingsModalOpen = useAppStore((s) => s.settingsModalOpen);
  const updateModalOpen = useAppStore((s) => s.updateModalOpen);
  const quickSwitcherOpen = useAppStore((s) => s.quickSwitcherOpen);
  const toast = useAppStore((s) => s.toast);

  const setWorkspace = useAppStore((s) => s.setWorkspace);
  const loadDocument = useAppStore((s) => s.loadDocument);
  const markSaved = useAppStore((s) => s.markSaved);
  const rebaseDocumentPath = useAppStore((s) => s.rebaseDocumentPath);
  const setSaving = useAppStore((s) => s.setSaving);
  const setLastKnownModifiedMs = useAppStore((s) => s.setLastKnownModifiedMs);
  const setExternalConflict = useAppStore((s) => s.setExternalConflict);
  const setSessionHydrated = useAppStore((s) => s.setSessionHydrated);
  const setRecoveryNotice = useAppStore((s) => s.setRecoveryNotice);
  const setMode = useAppStore((s) => s.setMode);
  const setPreferences = useAppStore((s) => s.setPreferences);
  const hydratePlugins = useAppStore((s) => s.hydratePlugins);
  const toggleMode = useAppStore((s) => s.toggleMode);
  const toggleLeftSidebar = useAppStore((s) => s.toggleLeftSidebar);
  const toggleFocusMode = useAppStore((s) => s.toggleFocusMode);
  const setFocusMode = useAppStore((s) => s.setFocusMode);
  const setExportModalOpen = useAppStore((s) => s.setExportModalOpen);
  const openSettingsModal = useAppStore((s) => s.openSettingsModal);
  const setSettingsModalOpen = useAppStore((s) => s.setSettingsModalOpen);
  const setQuickSwitcherOpen = useAppStore((s) => s.setQuickSwitcherOpen);
  const setUpdaterEnv = useAppStore((s) => s.setUpdaterEnv);
  const setUpdateModalOpen = useAppStore((s) => s.setUpdateModalOpen);
  const beginUpdateCheck = useAppStore((s) => s.beginUpdateCheck);
  const completeUpdateCheck = useAppStore((s) => s.completeUpdateCheck);
  const failUpdateCheck = useAppStore((s) => s.failUpdateCheck);
  const cancelTypographyAdjust = useAppStore((s) => s.cancelTypographyAdjust);
  const showToast = useAppStore((s) => s.showToast);
  const clearToast = useAppStore((s) => s.clearToast);

  const activePlugins = getEnabledPlugins(enabledPlugins);
  const isCenterOverlayActive = Boolean(
    centerOverlayOwner &&
      activePlugins.some(
        (p) => p.id === centerOverlayOwner && Boolean(p.EditorCenterOverlay)
      )
  );

  const notifyPluginsDocumentLoaded = useCallback(() => {
    const s = useAppStore.getState();
    const enabled = getEnabledPlugins(s.enabledPlugins);
    for (const plugin of enabled) {
      plugin.onDocumentLoaded?.({
        path: s.currentFilePath,
        name: s.currentFileName,
        content: s.markdown,
        modifiedMs: s.lastKnownModifiedMs,
        isDirty: s.isDirty,
      });
    }
  }, []);

  const editorRef = useRef<EditorHandle | null>(null);
  const editorHostRef = useRef<HTMLDivElement | null>(null);
  const handleInsertMarkdown = useCallback(
    (md: string, opts?: InsertMarkdownOptions) => {
      editorRef.current?.insertMarkdown(md, opts);
    },
    []
  );
  const getEditorDropRect = useCallback(
    () => editorHostRef.current?.getBoundingClientRect() ?? null,
    []
  );
  const [unsavedDraftFileName, setUnsavedDraftFileName] = useState<string | null>(null);
  const unsavedDraftResolverRef = useRef<((choice: UnsavedDraftChoice) => void) | null>(null);
  const lastCheckpointAtRef = useRef(0);
  const lastSavedSnapshotKeyRef = useRef<string | null>(null);
  const hasRecoverySnapshotRef = useRef(false);
  const recoveryOpSeqRef = useRef(0);
  const recoveryQueueRef = useRef<Promise<void>>(Promise.resolve());
  const allowWindowCloseRef = useRef(false);
  const isHandlingWindowCloseRef = useRef(false);

  const persistLastOpenedFile = useCallback((filePath: string | null): Promise<void> => {
    return api.setSetting(LAST_OPENED_FILE_SETTING_KEY, filePath ?? '').catch(() => {});
  }, []);

  const enqueueRecoveryOp = useCallback((op: () => Promise<void>): Promise<void> => {
    const next = recoveryQueueRef.current.then(op, op);
    recoveryQueueRef.current = next;
    return next;
  }, []);

  const saveRecoverySnapshotNow = useCallback(
    (snapshot: RecoverySnapshot): Promise<void> => {
      const seq = ++recoveryOpSeqRef.current;
      hasRecoverySnapshotRef.current = true;
      return enqueueRecoveryOp(async () => {
        if (seq !== recoveryOpSeqRef.current) return;
        await api.saveRecoverySnapshot(snapshot, seq).catch(() => {});
      });
    },
    [enqueueRecoveryOp]
  );

  const clearRecoverySnapshotNow = useCallback((): Promise<void> => {
    const seq = ++recoveryOpSeqRef.current;
    hasRecoverySnapshotRef.current = false;
    lastSavedSnapshotKeyRef.current = null;
    return enqueueRecoveryOp(async () => {
      await api.clearRecoverySnapshot(seq).catch(() => {});
    });
  }, [enqueueRecoveryOp]);

  const promptUnsavedDraft = useCallback((fileName: string): Promise<UnsavedDraftChoice> => {
    if (unsavedDraftResolverRef.current) {
      return Promise.resolve('cancel');
    }
    return new Promise<UnsavedDraftChoice>((resolve) => {
      unsavedDraftResolverRef.current = resolve;
      setUnsavedDraftFileName(fileName);
    });
  }, []);

  const resolveUnsavedDraftPrompt = useCallback((choice: UnsavedDraftChoice) => {
    const resolver = unsavedDraftResolverRef.current;
    unsavedDraftResolverRef.current = null;
    setUnsavedDraftFileName(null);
    resolver?.(choice);
  }, []);

  const openWorkspace = useCallback(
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

  const refreshWorkspace = useCallback(
    async (rootPath: string) => {
      try {
        const snap = await api.refreshWorkspace(rootPath);
        setWorkspace(snap);
      } catch (err) {
        showToast(extractErrorMessage(err), 'error');
      }
    },
    [setWorkspace, showToast]
  );

  const handleCheckUpdates = useCallback(
    async (source: 'startup' | 'manual') => {
      if (useAppStore.getState().updateChecking) {
        if (source === 'manual') {
          setUpdateModalOpen(true);
        }
        return;
      }
      beginUpdateCheck(source);
      try {
        const result = await api.updaterCheck();
        completeUpdateCheck(result, source);
      } catch (err) {
        failUpdateCheck(extractErrorMessage(err), source);
      }
    },
    [beginUpdateCheck, completeUpdateCheck, failUpdateCheck, setUpdateModalOpen]
  );

  const handleSave = useCallback(
    async (opts?: { force?: boolean; saveAs?: boolean; source?: DocumentSaveSource }): Promise<boolean> => {
      const initialState = useAppStore.getState();
      const initialRevision = initialState.docRevision;
      let targetPath = opts?.saveAs ? null : initialState.currentFilePath;
      let targetName = initialState.currentFileName;

      if (!targetPath) {
        const picked = await saveDialog({
          title: opts?.saveAs ? '另存为文档' : '保存文档',
          defaultPath: initialState.currentFileName || '未命名草稿.md',
          filters: [{ name: 'Markdown 文档', extensions: ['md', 'markdown'] }],
        });
        if (!picked) return false;
        if (useAppStore.getState().docRevision !== initialRevision) {
          return false;
        }
        targetPath = picked;
        const parts = picked.replace(/\\/g, '/').split('/');
        targetName = parts[parts.length - 1] || '未命名草稿.md';
      }

      const preWriteState = useAppStore.getState();
      const savedRevision = preWriteState.docRevision;
      const savedContent = preWriteState.markdown;

      setSaving(true);
      try {
        const res = await api.writeDocument(targetPath, savedContent, {
          expectedModifiedMs: opts?.saveAs ? null : preWriteState.lastKnownModifiedMs,
          force: opts?.force || opts?.saveAs || false,
        });
        markSaved(res.path, targetName, res.modifiedMs, {
          savedRevision,
          savedContent,
        });
        const latestState = useAppStore.getState();
        if (latestState.docRevision === savedRevision) {
          await persistLastOpenedFile(res.path);
          if (!latestState.isDirty) {
            await clearRecoverySnapshotNow();
          }
          const effectiveSource: DocumentSaveSource = opts?.saveAs
            ? 'save-as'
            : opts?.force
            ? 'force'
            : opts?.source ?? 'manual';
          const enabled = getEnabledPlugins(latestState.enabledPlugins);
          for (const plugin of enabled) {
            plugin.onDocumentSaved?.({
              path: res.path,
              name: targetName,
              content: savedContent,
              modifiedMs: res.modifiedMs,
              source: effectiveSource,
            });
          }
        }
        if (
          latestState.workspace &&
          isSameOrChildPath(res.path, latestState.workspace.rootPath)
        ) {
          refreshWorkspace(latestState.workspace.rootPath);
        }
        return true;
      } catch (err) {
        setSaving(false);
        if (useAppStore.getState().docRevision !== savedRevision) {
          return false;
        }
        if (isConflictError(err) && targetPath) {
          try {
            const diskDoc = await api.readDocument(targetPath);
            if (useAppStore.getState().docRevision === savedRevision) {
              setExternalConflict({
                kind: 'modified',
                diskContent: diskDoc.content,
                diskModifiedMs: diskDoc.modifiedMs,
              });
            }
          } catch {
            if (useAppStore.getState().docRevision === savedRevision) {
              setExternalConflict({ kind: 'modified' });
            }
          }
          showToast('文档已被外部修改，已暂停保存，请选择处理方式', 'error');
        } else {
          showToast(`保存失败：${extractErrorMessage(err)}`, 'error');
        }
        return false;
      }
    },
    [
      clearRecoverySnapshotNow,
      markSaved,
      persistLastOpenedFile,
      refreshWorkspace,
      setExternalConflict,
      setSaving,
      showToast,
    ]
  );

  const canLeaveCurrentDocument = useCallback(
    () =>
      ensureCanLeaveCurrentDocument({
        getState: () => useAppStore.getState(),
        saveCurrentDocument: () => handleSave({ source: 'leave' }),
        promptUnsavedDraft,
        onConflictBlocked: () => {
          showToast('当前文档存在外部变更冲突，请先在顶部提示条中选择处理方式', 'error');
        },
        onFileRecoveryBlocked: () => {
          showToast('当前文档包含未确认的恢复内容，请先在顶部提示条中选择处理方式', 'error');
        },
      }),
    [handleSave, promptUnsavedDraft, showToast]
  );

  const suppressExternalCheckRef = useRef(0);

  const checkExternalChange = useCallback(async () => {
    const state = useAppStore.getState();
    if (suppressExternalCheckRef.current > 0 || !state.currentFilePath || state.isSaving) {
      return;
    }
    const targetPath = state.currentFilePath;

    try {
      const diskMtime = await api.statDocument(targetPath);
      if (
        suppressExternalCheckRef.current > 0 ||
        useAppStore.getState().currentFilePath !== targetPath
      ) {
        return;
      }
      if (diskMtime === null) {
        setExternalConflict({ kind: 'deleted' });
        return;
      }
      const latest = useAppStore.getState();
      if (latest.lastKnownModifiedMs !== null && diskMtime === latest.lastKnownModifiedMs) {
        return;
      }
      const diskDoc = await api.readDocument(targetPath);
      if (
        suppressExternalCheckRef.current > 0 ||
        useAppStore.getState().currentFilePath !== targetPath
      ) {
        return;
      }
      const afterRead = useAppStore.getState();
      if (diskDoc.content === afterRead.markdown) {
        setLastKnownModifiedMs(diskDoc.modifiedMs);
        setExternalConflict(null);
        return;
      }
      if (!afterRead.isDirty) {
        loadDocument(diskDoc.path, diskDoc.name, diskDoc.content, diskDoc.modifiedMs);
        notifyPluginsDocumentLoaded();
        showToast('文档已被外部修改，已自动重新加载', 'info');
      } else {
        setExternalConflict({
          kind: 'modified',
          diskContent: diskDoc.content,
          diskModifiedMs: diskDoc.modifiedMs,
        });
      }
    } catch {
      // ignore transient stat/read errors during external atomic saves
    }
  }, [loadDocument, setExternalConflict, setLastKnownModifiedMs, showToast]);

  const handleOpenWorkspace = useCallback(async () => {
    const picked = await openDialog({
      title: '选择工作区文件夹',
      directory: true,
      multiple: false,
    });
    if (!picked || typeof picked !== 'string') return;
    await openWorkspace(picked);
  }, [openWorkspace]);

  const handleSelectFile = useCallback(
    async (path: string) => {
      const current = useAppStore.getState().currentFilePath;
      if (current && normalizePathForCompare(current) === normalizePathForCompare(path)) {
        return;
      }
      if (!(await canLeaveCurrentDocument())) {
        return;
      }
      try {
        const doc = await api.readDocument(path);
        loadDocument(doc.path, doc.name, doc.content, doc.modifiedMs);
        notifyPluginsDocumentLoaded();
        persistLastOpenedFile(doc.path);
        clearRecoverySnapshotNow();
      } catch (err) {
        showToast(`打开文档失败：${extractErrorMessage(err)}`, 'error');
      }
    },
    [
      canLeaveCurrentDocument,
      clearRecoverySnapshotNow,
      loadDocument,
      notifyPluginsDocumentLoaded,
      persistLastOpenedFile,
      showToast,
    ]
  );

  const handleOpenSingleFile = useCallback(async () => {
    const picked = await openDialog({
      title: '打开文档',
      multiple: false,
      filters: [{ name: 'Markdown 文档', extensions: ['md', 'markdown', 'txt'] }],
    });
    if (!picked || typeof picked !== 'string') return;
    await handleSelectFile(picked);
  }, [handleSelectFile]);

  const handleNewDraft = useCallback(async () => {
    if (!(await canLeaveCurrentDocument())) {
      return;
    }
    loadDocument(null, DEFAULT_DRAFT_NAME, '# \n\n');
    notifyPluginsDocumentLoaded();
    persistLastOpenedFile(null);
    clearRecoverySnapshotNow();
    setTimeout(() => editorRef.current?.focus(), 60);
  }, [canLeaveCurrentDocument, clearRecoverySnapshotNow, loadDocument, notifyPluginsDocumentLoaded, persistLastOpenedFile]);

  const handleCreateDocumentWithContent = useCallback(
    async (title: string, content: string) => {
      if (!(await canLeaveCurrentDocument())) {
        return;
      }
      const cleanName = title.trim().replace(/[\\/:*?"<>|]/g, '_') || '转写文稿';
      const fileName = cleanName.endsWith('.md') ? cleanName : `${cleanName}.md`;
      const hasContent = content.trim().length > 0;
      loadDocument(null, fileName, content, null, { markDirty: hasContent });
      notifyPluginsDocumentLoaded();
      persistLastOpenedFile(null);
      if (!hasContent) {
        clearRecoverySnapshotNow();
      }
      setTimeout(() => editorRef.current?.focus(), 60);
    },
    [canLeaveCurrentDocument, clearRecoverySnapshotNow, loadDocument, notifyPluginsDocumentLoaded, persistLastOpenedFile]
  );

  const handleRestoreDocumentContent = useCallback(
    async (nextContent: string): Promise<boolean> => {
      const s = useAppStore.getState();
      if (s.externalConflict) {
        showToast('当前文档存在外部变更冲突，请先在顶部提示条中选择处理方式', 'error');
        return false;
      }
      if (s.recoveryNotice?.kind === 'file') {
        showToast('当前文档包含未确认的恢复内容，请先在顶部提示条中选择处理方式', 'error');
        return false;
      }
      loadDocument(s.currentFilePath, s.currentFileName, nextContent, s.lastKnownModifiedMs, {
        markDirty: true,
      });
      if (s.currentFilePath) {
        return await handleSave({ source: 'manual' });
      }
      return true;
    },
    [handleSave, loadDocument, showToast]
  );

  const handleCreateFile = useCallback(
    async (parentDir: string, name: string) => {
      if (!(await canLeaveCurrentDocument())) {
        return;
      }
      try {
        const doc = await api.createFile(parentDir, name);
        loadDocument(doc.path, doc.name, doc.content, doc.modifiedMs);
        notifyPluginsDocumentLoaded();
        persistLastOpenedFile(doc.path);
        clearRecoverySnapshotNow();
        if (workspace) await refreshWorkspace(workspace.rootPath);
      } catch (err) {
        showToast(extractErrorMessage(err), 'error');
      }
    },
    [
      canLeaveCurrentDocument,
      clearRecoverySnapshotNow,
      loadDocument,
      notifyPluginsDocumentLoaded,
      persistLastOpenedFile,
      refreshWorkspace,
      showToast,
      workspace,
    ]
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
      suppressExternalCheckRef.current += 1;
      try {
        const newPath = await api.renameEntry(oldPath, newName);
        const latestState = useAppStore.getState();
        const rebased = computeRenameRebase(latestState, oldPath, newPath, newName);
        if (rebased) {
          rebaseDocumentPath(rebased.path, rebased.name);
          persistLastOpenedFile(rebased.path);
        }
        const enabled = getEnabledPlugins(latestState.enabledPlugins);
        for (const plugin of enabled) {
          plugin.onEntryRenamed?.(oldPath, newPath);
        }
        if (workspace) await refreshWorkspace(workspace.rootPath);
      } catch (err) {
        showToast(extractErrorMessage(err), 'error');
      } finally {
        suppressExternalCheckRef.current = Math.max(0, suppressExternalCheckRef.current - 1);
      }
    },
    [persistLastOpenedFile, rebaseDocumentPath, refreshWorkspace, showToast, workspace]
  );

  const handleDeleteEntry = useCallback(
    async (path: string, name: string) => {
      const ok = await confirm(`删除「${name}」后无法恢复，是否继续？`, {
        title: '确认删除',
        kind: 'warning',
        okLabel: '删除',
        cancelLabel: '取消',
      });
      if (!ok) return;
      suppressExternalCheckRef.current += 1;
      try {
        const latestPath = useAppStore.getState().currentFilePath;
        await api.deleteEntry(path);
        if (latestPath && isSameOrChildPath(latestPath, path)) {
          loadDocument(null, DEFAULT_DRAFT_NAME, '');
          notifyPluginsDocumentLoaded();
          persistLastOpenedFile(null);
          clearRecoverySnapshotNow();
        }
        if (workspace) await refreshWorkspace(workspace.rootPath);
        showToast(`已删除 ${name}`, 'info');
      } catch (err) {
        showToast(extractErrorMessage(err), 'error');
      } finally {
        suppressExternalCheckRef.current = Math.max(0, suppressExternalCheckRef.current - 1);
      }
    },
    [
      clearRecoverySnapshotNow,
      loadDocument,
      persistLastOpenedFile,
      refreshWorkspace,
      showToast,
      workspace,
    ]
  );

  // Reveal window once initial session is hydrated and first frame paints (paired with visible: false in tauri.conf.json)
  useEffect(() => {
    let shown = false;
    const revealWindow = () => {
      if (shown) return;
      shown = true;
      try {
        getCurrentWindow().show().catch(() => {});
      } catch {
        // Ignore when running outside Tauri webview (e.g. browser preview)
      }
    };
    let raf1 = 0;
    let raf2 = 0;
    if (sessionHydrated) {
      raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(revealWindow);
      });
    }
    const fallbackTimer = window.setTimeout(revealWindow, 800);
    return () => {
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
      window.clearTimeout(fallbackTimer);
    };
  }, [sessionHydrated]);

  // Hydrate unified settings, updater env, plugin enabled states, last workspace, and last/recovered document via single bootstrap IPC
  useEffect(() => {
    let startupUpdateTimer: number | null = null;
    let disposed = false;

    api
      .bootstrap()
      .then(async ({ settings, updaterEnv, dbRecovered, recoverySnapshot }) => {
        if (disposed) return;
        setUpdaterEnv(updaterEnv);
        if (dbRecovered) {
          showToast('检测到本地配置库异常，已自动备份并重建', 'info');
        }
        if (settings.last_workspace) {
          openWorkspace(settings.last_workspace);
        }

        // Restore last edited document or crash-recovery snapshot
        const resolution = await resolveStartupSession({
          settings,
          recoverySnapshot,
          readDocument: (p) => api.readDocument(p),
          welcomeMarkdown: WELCOME_MARKDOWN,
        });
        if (disposed) return;

        const restoredFromSnapshot = Boolean(
          resolution.recoveryNotice || (resolution.isDirty && recoverySnapshot?.isDirty)
        );
        hasRecoverySnapshotRef.current = restoredFromSnapshot;
        if (restoredFromSnapshot) {
          lastCheckpointAtRef.current = Date.now();
          lastSavedSnapshotKeyRef.current = getRecoverySnapshotFingerprint({
            currentFilePath: resolution.path,
            currentFileName: resolution.name,
            markdown: resolution.content,
            lastKnownModifiedMs: resolution.modifiedMs,
          });
        } else {
          lastSavedSnapshotKeyRef.current = null;
        }
        loadDocument(
          resolution.path,
          resolution.name,
          resolution.content,
          resolution.modifiedMs,
          {
            markDirty: resolution.isDirty,
            recoveryNotice: resolution.recoveryNotice,
          }
        );
        setSessionHydrated(true);

        if (resolution.clearRecoverySnapshot) {
          clearRecoverySnapshotNow();
        }
        if (resolution.clearLastOpenedFile) {
          persistLastOpenedFile(null);
        }
        if (resolution.markSessionInitialized) {
          api.setSetting(SESSION_INITIALIZED_SETTING_KEY, 'true').catch(() => {});
        }
        if (resolution.toastMessage) {
          showToast(resolution.toastMessage, 'info');
        }

        // Hydrate unified app preferences
        const prefPatch: Partial<typeof preferences> = {};
        if (settings['pref.defaultMode'] === 'source' || settings['pref.defaultMode'] === 'wysiwyg') {
          prefPatch.defaultMode = settings['pref.defaultMode'];
          if (useAppStore.getState().mode !== settings['pref.defaultMode']) {
            setMode(settings['pref.defaultMode']);
          }
        }
        if (settings['pref.autoSaveEnabled'] !== undefined) {
          prefPatch.autoSaveEnabled = settings['pref.autoSaveEnabled'] !== 'false';
        }
        if (settings['pref.autoSaveDelayMs']) {
          const parsed = Number(settings['pref.autoSaveDelayMs']);
          if (parsed >= 300) prefPatch.autoSaveDelayMs = parsed;
        }
        let autoCheckUpdate = true;
        if (settings['pref.autoCheckUpdate'] !== undefined) {
          autoCheckUpdate = settings['pref.autoCheckUpdate'] !== 'false';
          prefPatch.autoCheckUpdate = autoCheckUpdate;
        }
        if (settings['pref.editorLineHeight']) {
          const parsed = Number(settings['pref.editorLineHeight']);
          if (Number.isFinite(parsed)) {
            prefPatch.editorLineHeight = clampEditorLineHeight(parsed);
          }
        }
        if (settings['pref.editorPageWidth']) {
          const parsed = Number(settings['pref.editorPageWidth']);
          if (Number.isFinite(parsed)) {
            prefPatch.editorPageWidth = clampEditorPageWidth(parsed);
          }
        }
        if (settings['pref.pandocPath'] !== undefined) prefPatch.pandocPath = settings['pref.pandocPath'];
        if (settings['pref.pandocDefaultFormat']) prefPatch.pandocDefaultFormat = settings['pref.pandocDefaultFormat'];
        if (settings['pref.pandocDefaultToc'] !== undefined) prefPatch.pandocDefaultToc = settings['pref.pandocDefaultToc'] === 'true';
        if (settings['pref.pandocDefaultNumberSections'] !== undefined)
          prefPatch.pandocDefaultNumberSections = settings['pref.pandocDefaultNumberSections'] === 'true';
        if (settings['pref.pandocDefaultEmbedPaperCss'] !== undefined)
          prefPatch.pandocDefaultEmbedPaperCss = settings['pref.pandocDefaultEmbedPaperCss'] !== 'false';
        if (settings['pref.pandocDefaultPdfEngine'] !== undefined)
          prefPatch.pandocDefaultPdfEngine = settings['pref.pandocDefaultPdfEngine'];
        if (settings['pref.pandocDefaultReferenceDoc'] !== undefined)
          prefPatch.pandocDefaultReferenceDoc = settings['pref.pandocDefaultReferenceDoc'];
        if (settings['pref.pandocDefaultExtraArgs'] !== undefined)
          prefPatch.pandocDefaultExtraArgs = settings['pref.pandocDefaultExtraArgs'];
        if (Object.keys(prefPatch).length > 0) {
          setPreferences(prefPatch);
        }

        // Hydrate plugin enabled states via generic plugin abstraction
        const pluginMap: Record<string, boolean> = {};
        for (const p of BUILTIN_PLUGINS) {
          p.hydrateSettings?.(settings);
          const key = `plugin.${p.id}.enabled`;
          if (settings[key] !== undefined) {
            pluginMap[p.id] = settings[key] === 'true';
          } else if (p.resolveInitialEnabled) {
            try {
              const resolved = await p.resolveInitialEnabled(settings);
              pluginMap[p.id] = resolved;
              api.setSetting(key, String(resolved)).catch(() => {});
            } catch {
              pluginMap[p.id] = p.defaultEnabled;
            }
          } else {
            pluginMap[p.id] = p.defaultEnabled;
          }
        }
        if (disposed) return;
        hydratePlugins(pluginMap);
        notifyPluginsDocumentLoaded();

        // Silent startup auto-update check (delayed so initial writing canvas stays snappy)
        if (autoCheckUpdate) {
          startupUpdateTimer = window.setTimeout(() => {
            if (!disposed) {
              handleCheckUpdates('startup');
            }
          }, 1800);
        }
      })
      .catch(() => {
        if (!disposed) {
          loadDocument(null, DEFAULT_DRAFT_NAME, WELCOME_MARKDOWN);
          setSessionHydrated(true);
        }
      });

    return () => {
      disposed = true;
      if (startupUpdateTimer !== null) {
        window.clearTimeout(startupUpdateTimer);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handleCheckUpdates, openWorkspace, setUpdaterEnv]);

  // Listen for external workspace filesystem events & window focus
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    listen('workspace:changed', () => {
      const ws = useAppStore.getState().workspace;
      if (ws) refreshWorkspace(ws.rootPath);
      checkExternalChange();
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});

    const onFocus = () => {
      checkExternalChange();
    };
    window.addEventListener('focus', onFocus);

    return () => {
      if (unlisten) unlisten();
      window.removeEventListener('focus', onFocus);
    };
  }, [checkExternalChange, refreshWorkspace]);

  // Debounced auto-save for opened local files (respects Settings & pauses during external conflicts or unacknowledged file recovery)
  useEffect(() => {
    if (
      !preferences.autoSaveEnabled ||
      !isDirty ||
      !currentFilePath ||
      externalConflict ||
      recoveryNotice?.kind === 'file'
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      handleSave({ source: 'auto' });
    }, preferences.autoSaveDelayMs);
    return () => window.clearTimeout(timer);
  }, [
    preferences.autoSaveEnabled,
    preferences.autoSaveDelayMs,
    isDirty,
    markdown,
    currentFilePath,
    externalConflict,
    recoveryNotice,
    handleSave,
  ]);

  // Continuous crash/power-loss recovery checkpoint (400ms debounce + 3s max-wait flush for any dirty state)
  useEffect(() => {
    if (!sessionHydrated) return;

    if (!isDirty) {
      if (hasRecoverySnapshotRef.current) {
        clearRecoverySnapshotNow();
      }
      return;
    }

    const currentKey = getRecoverySnapshotFingerprint({
      currentFilePath,
      currentFileName,
      markdown,
      lastKnownModifiedMs: useAppStore.getState().lastKnownModifiedMs,
    });
    if (hasRecoverySnapshotRef.current && lastSavedSnapshotKeyRef.current === currentKey) {
      return;
    }

    const flushSnapshot = () => {
      const latest = useAppStore.getState();
      if (!latest.isDirty) return;
      const latestKey = getRecoverySnapshotFingerprint(latest);
      if (hasRecoverySnapshotRef.current && lastSavedSnapshotKeyRef.current === latestKey) {
        return;
      }
      lastCheckpointAtRef.current = Date.now();
      lastSavedSnapshotKeyRef.current = latestKey;
      saveRecoverySnapshotNow(buildRecoverySnapshot(latest));
    };

    const elapsed = Date.now() - lastCheckpointAtRef.current;
    if (elapsed >= 3000) {
      flushSnapshot();
      return;
    }

    const timer = window.setTimeout(flushSnapshot, 400);
    return () => window.clearTimeout(timer);
  }, [
    sessionHydrated,
    isDirty,
    markdown,
    currentFilePath,
    currentFileName,
    clearRecoverySnapshotNow,
    saveRecoverySnapshotNow,
  ]);

  // Graceful window close protection (flush local edits or prompt for unsaved untitled draft)
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    const destroyWindowSafely = async () => {
      try {
        allowWindowCloseRef.current = true;
        await getCurrentWindow().destroy();
      } catch (err) {
        allowWindowCloseRef.current = false;
        showToast(`关闭窗口失败：${extractErrorMessage(err)}`, 'error');
      }
    };
    try {
      getCurrentWindow()
        .onCloseRequested(async (event) => {
          if (allowWindowCloseRef.current) return;
          const state = useAppStore.getState();
          if (!state.isDirty && !state.externalConflict && state.recoveryNotice?.kind !== 'file') {
            if (!hasRecoverySnapshotRef.current) {
              return;
            }
            event.preventDefault();
            if (isHandlingWindowCloseRef.current) return;
            isHandlingWindowCloseRef.current = true;
            try {
              await clearRecoverySnapshotNow();
              await destroyWindowSafely();
            } finally {
              isHandlingWindowCloseRef.current = false;
            }
            return;
          }

          event.preventDefault();
          if (isHandlingWindowCloseRef.current) return;
          isHandlingWindowCloseRef.current = true;

          try {
            if (state.isDirty) {
              const currentKey = getRecoverySnapshotFingerprint(state);
              if (!hasRecoverySnapshotRef.current || lastSavedSnapshotKeyRef.current !== currentKey) {
                lastCheckpointAtRef.current = Date.now();
                lastSavedSnapshotKeyRef.current = currentKey;
                await saveRecoverySnapshotNow(buildRecoverySnapshot(state));
              }
            }

            const canClose = await canLeaveCurrentDocument();
            if (canClose) {
              await clearRecoverySnapshotNow();
              await destroyWindowSafely();
            }
          } finally {
            isHandlingWindowCloseRef.current = false;
          }
        })
        .then((fn) => {
          unlisten = fn;
        })
        .catch(() => {});
    } catch {
      // Ignore when running outside Tauri webview
    }

    return () => {
      if (unlisten) unlisten();
    };
  }, [canLeaveCurrentDocument, clearRecoverySnapshotNow, saveRecoverySnapshotNow, showToast]);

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
      const isSettingsOpen = useAppStore.getState().settingsModalOpen;

      if (mod && e.key === ',') {
        if (document.querySelector('dialog[open]')) return;
        e.preventDefault();
        if (isSettingsOpen) {
          setSettingsModalOpen(false);
        } else {
          openSettingsModal();
        }
        return;
      }

      if (isSettingsOpen) {
        if (e.key === 'Escape') {
          if (
            e.isComposing ||
            e.keyCode === 229 ||
            e.defaultPrevented ||
            document.querySelector('dialog[open]')
          ) {
            return;
          }
          e.preventDefault();
          setSettingsModalOpen(false);
        }
        return;
      }

      if (mod && !e.altKey && e.key === '/') {
        e.preventDefault();
        toggleMode();
      } else if (mod && !e.altKey && e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave({ saveAs: true });
      } else if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave();
      } else if (mod && !e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        handleNewDraft();
      } else if (mod && !e.altKey && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        handleOpenWorkspace();
      } else if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        handleOpenSingleFile();
      } else if (mod && !e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setQuickSwitcherOpen(true);
      } else if (mod && !e.altKey && e.key === '\\') {
        e.preventDefault();
        toggleLeftSidebar();
      } else if (mod && !e.altKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setExportModalOpen(true);
      } else if (mod && !e.altKey && e.shiftKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        toggleFocusMode();
      } else if (e.key === 'Escape') {
        if (
          e.isComposing ||
          e.keyCode === 229 ||
          e.defaultPrevented ||
          document.querySelector('dialog[open]')
        ) {
          return;
        }
        const enabled = getEnabledPlugins(useAppStore.getState().enabledPlugins);
        for (const plugin of enabled) {
          if (plugin.handleKeyDown?.(e)) {
            return;
          }
        }
        if (useAppStore.getState().typographyAdjusting) {
          cancelTypographyAdjust();
        } else if (useAppStore.getState().focusMode) {
          setFocusMode(false);
        }
      } else {
        const enabled = getEnabledPlugins(useAppStore.getState().enabledPlugins);
        for (const plugin of enabled) {
          if (plugin.handleKeyDown?.(e)) {
            break;
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    cancelTypographyAdjust,
    handleNewDraft,
    handleOpenSingleFile,
    handleOpenWorkspace,
    handleSave,
    openSettingsModal,
    setExportModalOpen,
    setFocusMode,
    setQuickSwitcherOpen,
    setSettingsModalOpen,
    toggleFocusMode,
    toggleLeftSidebar,
    toggleMode,
  ]);

  // Update window title subtly
  useEffect(() => {
    document.title = `${isDirty ? '● ' : ''}${currentFileName} — ${APP_NAME}`;
  }, [currentFileName, isDirty]);

  const activeLineHeight = typographyDraft?.lineHeight ?? preferences.editorLineHeight;
  const activePageWidth = typographyDraft?.pageWidth ?? preferences.editorPageWidth;

  return (
    <div
      data-font={fontPreset}
      style={
        {
          '--editor-line-height': activeLineHeight,
          '--editor-page-width': `${activePageWidth}px`,
        } as CSSProperties
      }
      className="h-screen w-screen flex flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
    >
      <div
        inert={settingsModalOpen || undefined}
        aria-hidden={settingsModalOpen || undefined}
        className="flex-1 min-h-0 flex flex-col overflow-hidden"
      >
      <Topbar
        onNewFile={handleNewDraft}
        onOpenFile={handleOpenSingleFile}
        onOpenWorkspace={handleOpenWorkspace}
        onSave={() => handleSave()}
        onSaveAs={() => handleSave({ saveAs: true })}
        onCheckUpdates={() => handleCheckUpdates('manual')}
      />

      {recoveryNotice && !externalConflict && (
        <div
          role="status"
          className="shrink-0 px-4 py-2 bg-[var(--amber-soft)] border-b border-[var(--amber-border)] flex flex-wrap items-center justify-between gap-2 text-[12.5px]"
        >
          <span className="text-[var(--ink-primary)]">
            {recoveryNotice.kind === 'draft'
              ? '已恢复上次意外中断前未保存的草稿。'
              : recoveryNotice.kind === 'missing-file'
              ? '原文档已移动或删除，已恢复上次意外中断前未保存的内容。'
              : recoveryNotice.diskChangedExternally
              ? '已恢复上次意外中断前未保存的修改（磁盘文档同时也有外部更新）。'
              : '已恢复上次意外中断前未保存的修改。'}
          </span>
          <div className="flex items-center gap-1.5">
            {recoveryNotice.kind === 'file' && (
              <Button
                variant="default"
                size="xs"
                onClick={async () => {
                  const targetPath =
                    useAppStore.getState().currentFilePath ?? recoveryNotice.filePath;
                  try {
                    const doc = await api.readDocument(targetPath);
                    loadDocument(doc.path, doc.name, doc.content, doc.modifiedMs);
                    notifyPluginsDocumentLoaded();
                    clearRecoverySnapshotNow();
                    showToast('已加载磁盘版本', 'info');
                  } catch (err) {
                    showToast(extractErrorMessage(err), 'error');
                  }
                }}
              >
                加载磁盘版本
              </Button>
            )}
            <Button
              variant="primary"
              size="xs"
              onClick={() =>
                handleSave(
                  recoveryNotice.kind === 'missing-file' ? { saveAs: true } : undefined
                )
              }
            >
              {recoveryNotice.kind === 'draft'
                ? '保存草稿'
                : recoveryNotice.kind === 'missing-file'
                ? '另存为文档'
                : '保存恢复内容'}
            </Button>
            {recoveryNotice.kind !== 'file' && (
              <IconButton
                onClick={() => setRecoveryNotice(null)}
                aria-label="关闭恢复提示"
                className="p-0.5"
              >
                <X className="w-3.5 h-3.5" />
              </IconButton>
            )}
          </div>
        </div>
      )}

      {externalConflict && (
        <div
          role="alert"
          className="shrink-0 px-4 py-2 bg-[var(--amber-soft)] border-b border-[var(--amber-border)] flex flex-wrap items-center justify-between gap-2 text-[12.5px]"
        >
          <span className="text-[var(--ink-primary)]">
            {externalConflict.kind === 'deleted'
              ? '当前文档已被外部移动或删除，编辑器仍保留当前内容。'
              : '当前文档已被外部修改，本地有未保存改动，已暂停自动保存。'}
          </span>
          <div className="flex items-center gap-1.5">
            {externalConflict.kind === 'modified' && (
              <Button
                variant="default"
                size="xs"
                onClick={async () => {
                  if (!currentFilePath) return;
                  try {
                    const doc = await api.readDocument(currentFilePath);
                    loadDocument(doc.path, doc.name, doc.content, doc.modifiedMs);
                    notifyPluginsDocumentLoaded();
                    showToast('已加载外部版本', 'info');
                  } catch (err) {
                    showToast(extractErrorMessage(err), 'error');
                  }
                }}
              >
                加载外部版本
              </Button>
            )}
            <Button
              variant="primary"
              size="xs"
              onClick={() => handleSave({ force: true })}
            >
              {externalConflict.kind === 'deleted' ? '重新保存文档' : '覆盖外部文档'}
            </Button>
            <Button
              variant="default"
              size="xs"
              onClick={() => handleSave({ saveAs: true })}
            >
              另存为副本
            </Button>
          </div>
        </div>
      )}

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
          onSaveDocument={() => handleSave({ source: 'manual' })}
        />

        <div className="flex-1 min-w-0 flex flex-col overflow-hidden relative">
          <div
            ref={editorHostRef}
            inert={isCenterOverlayActive || undefined}
            aria-hidden={isCenterOverlayActive || undefined}
            className="flex-1 min-h-0 flex flex-col overflow-hidden"
          >
            <EditorContainer ref={editorRef} />
          </div>

          <Suspense fallback={null}>
            {activePlugins.map((plugin) => {
              const EditorCenterOverlay = plugin.EditorCenterOverlay;
              return EditorCenterOverlay ? (
                <EditorCenterOverlay
                  key={plugin.id}
                  onRestoreContent={handleRestoreDocumentContent}
                  onCreateDocumentWithContent={handleCreateDocumentWithContent}
                />
              ) : null;
            })}
          </Suspense>

          <Suspense fallback={null}>
            {activePlugins.map((plugin) => {
              const EditorBottomPanel = plugin.EditorBottomPanel;
              return EditorBottomPanel ? (
                <EditorBottomPanel
                  key={plugin.id}
                  onInsertMarkdown={handleInsertMarkdown}
                  getEditorDropRect={getEditorDropRect}
                />
              ) : null;
            })}
          </Suspense>
        </div>

        <Suspense fallback={null}>
          {activePlugins.map((plugin) => {
            const RightSidebar = plugin.RightSidebar;
            return RightSidebar ? (
              <RightSidebar
                key={plugin.id}
                onInsertMarkdown={handleInsertMarkdown}
              />
            ) : null;
          })}
        </Suspense>
      </div>

      <StatusBar />

      {/* Enabled Plugin Focus Mode Widgets */}
      {focusMode && (
        <Suspense fallback={null}>
          {activePlugins.map((plugin) => {
            const FocusWidgets = plugin.FocusWidgets;
            return FocusWidgets ? <FocusWidgets key={plugin.id} /> : null;
          })}
        </Suspense>
      )}
      </div>

      {/* Core Modals (lazily loaded & mounted only when open) */}
      <Suspense fallback={null}>
        {exportModalOpen && <ExportDialog />}
        {settingsModalOpen && (
          <SettingsModal onCheckUpdates={() => handleCheckUpdates('manual')} />
        )}
        {updateModalOpen && (
          <UpdateDialog
            onManualRecheck={() => handleCheckUpdates('manual')}
            onSaveBeforeUpdate={() => handleSave()}
          />
        )}
        {unsavedDraftFileName !== null && (
          <UnsavedDraftDialog
            open
            fileName={unsavedDraftFileName}
            onResolve={resolveUnsavedDraftPrompt}
          />
        )}
        {quickSwitcherOpen && <QuickSwitcher onSelectFile={handleSelectFile} />}
      </Suspense>

      {/* Enabled Plugin Modals */}
      <Suspense fallback={null}>
        {activePlugins.map((plugin) => {
          const OverlayModals = plugin.OverlayModals;
          return OverlayModals ? (
            <OverlayModals
              key={plugin.id}
              onInsertMarkdown={(md) => editorRef.current?.insertMarkdown(md)}
              onCreateDocumentWithContent={handleCreateDocumentWithContent}
            />
          ) : null;
        })}
      </Suspense>

      {/* Floating Toast (浮层统一光影 + 图标语义 + 可关闭) */}
      {toast && (
        <div
          role={toast.kind === 'error' ? 'alert' : 'status'}
          aria-live={toast.kind === 'error' ? 'assertive' : 'polite'}
          className={`fixed bottom-10 right-4 z-[60] max-w-sm flex items-start gap-2 pl-3 pr-2 py-2 rounded-lg text-[12.5px] bg-[var(--bg-elevated)] shadow-[var(--shadow-popover)] border ${
            toast.kind === 'error'
              ? 'border-[var(--danger-border)] text-[var(--danger)]'
              : toast.kind === 'success'
              ? 'border-[var(--sage-border)] text-[var(--sage)]'
              : 'border-[var(--border-strong)] text-[var(--ink-primary)]'
          }`}
        >
          {toast.kind === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          ) : toast.kind === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          ) : (
            <Info className="w-4 h-4 shrink-0 mt-0.5 text-[var(--ink-secondary)]" aria-hidden="true" />
          )}
          <span className="leading-snug flex-1 min-w-0">{toast.text}</span>
          <IconButton
            onClick={clearToast}
            aria-label="关闭提示"
            className="p-0.5 -mr-0.5 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </IconButton>
        </div>
      )}
    </div>
  );
}
