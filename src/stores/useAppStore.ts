import { create } from 'zustand';
import type {
  EditorMode,
  FlomoMcpConfig,
  FlomoMemo,
  FlomoStats,
  FlomoTagCount,
  FontPreset,
  ThemePreference,
  WorkspaceSnapshot,
} from '../types';
import { WELCOME_MARKDOWN } from '../lib/markdown';

export interface ToastMessage {
  id: number;
  kind: 'info' | 'success' | 'error';
  text: string;
}

export interface ExternalConflict {
  kind: 'modified' | 'deleted';
  diskContent?: string;
  diskModifiedMs?: number;
}

interface AppStore {
  // Workspace & Document
  workspace: WorkspaceSnapshot | null;
  currentFilePath: string | null;
  currentFileName: string;
  markdown: string;
  docRevision: number; // Increments when external file load / new doc happens
  isDirty: boolean;
  isSaving: boolean;
  lastSavedAt: string | null;
  lastKnownModifiedMs: number | null;
  externalConflict: ExternalConflict | null;

  // Editor & UI
  mode: EditorMode;
  leftSidebarOpen: boolean;
  leftSidebarTab: 'files' | 'outline';
  rightSidebarOpen: boolean;
  focusMode: boolean;
  theme: ThemePreference;
  fontPreset: FontPreset;
  exportModalOpen: boolean;
  flomoSettingsOpen: boolean;
  quickSwitcherOpen: boolean;

  // Flomo
  flomoMemos: FlomoMemo[];
  flomoTags: FlomoTagCount[];
  flomoStats: FlomoStats | null;
  flomoMcpConfig: FlomoMcpConfig | null;
  flomoSearch: string;
  flomoSelectedTag: string | null;
  flomoSyncing: boolean;
  flomoImporting: boolean;

  // Toast
  toast: ToastMessage | null;

  // Actions
  setWorkspace: (ws: WorkspaceSnapshot | null) => void;
  loadDocument: (path: string | null, name: string, content: string, modifiedMs?: number | null) => void;
  updateMarkdown: (content: string, markDirty?: boolean) => void;
  markSaved: (path?: string, name?: string, modifiedMs?: number | null) => void;
  setLastKnownModifiedMs: (ms: number | null) => void;
  setExternalConflict: (conflict: ExternalConflict | null) => void;
  setSaving: (saving: boolean) => void;
  setMode: (mode: EditorMode) => void;
  toggleMode: () => void;
  toggleLeftSidebar: () => void;
  setLeftSidebarTab: (tab: 'files' | 'outline') => void;
  toggleRightSidebar: () => void;
  setRightSidebarOpen: (open: boolean) => void;
  toggleFocusMode: () => void;
  setFocusMode: (focus: boolean) => void;
  setTheme: (theme: ThemePreference) => void;
  setFontPreset: (preset: FontPreset) => void;
  setExportModalOpen: (open: boolean) => void;
  setFlomoSettingsOpen: (open: boolean) => void;
  setQuickSwitcherOpen: (open: boolean) => void;

  setFlomoMemos: (memos: FlomoMemo[]) => void;
  setFlomoTags: (tags: FlomoTagCount[]) => void;
  setFlomoStats: (stats: FlomoStats | null) => void;
  setFlomoMcpConfig: (cfg: FlomoMcpConfig | null) => void;
  setFlomoSearch: (q: string) => void;
  setFlomoSelectedTag: (tag: string | null) => void;
  setFlomoSyncing: (v: boolean) => void;
  setFlomoImporting: (v: boolean) => void;

  showToast: (text: string, kind?: 'info' | 'success' | 'error') => void;
  clearToast: () => void;
}

function getInitialTheme(): ThemePreference {
  try {
    const saved = localStorage.getItem('fullhouse-color-scheme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore
  }
  return 'system';
}

function getInitialFont(): FontPreset {
  try {
    const saved = localStorage.getItem('fullhouse-font-preset');
    if (saved === 'sans' || saved === 'serif') return saved;
  } catch {
    // ignore
  }
  return 'serif';
}

export function applyThemeToDocument(theme: ThemePreference) {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) {
    meta.content = theme === 'system' ? 'light dark' : theme;
  }
  try {
    if (theme === 'system') {
      localStorage.removeItem('fullhouse-color-scheme');
    } else {
      localStorage.setItem('fullhouse-color-scheme', theme);
    }
  } catch {
    // ignore
  }
}

let toastTimer: number | null = null;

export const useAppStore = create<AppStore>((set) => ({
  workspace: null,
  currentFilePath: null,
  currentFileName: '未命名草稿.md',
  markdown: WELCOME_MARKDOWN,
  docRevision: 1,
  isDirty: false,
  isSaving: false,
  lastSavedAt: null,
  lastKnownModifiedMs: null,
  externalConflict: null,

  mode: 'wysiwyg',
  leftSidebarOpen: true,
  leftSidebarTab: 'files',
  rightSidebarOpen: false,
  focusMode: false,
  theme: getInitialTheme(),
  fontPreset: getInitialFont(),
  exportModalOpen: false,
  flomoSettingsOpen: false,
  quickSwitcherOpen: false,

  flomoMemos: [],
  flomoTags: [],
  flomoStats: null,
  flomoMcpConfig: null,
  flomoSearch: '',
  flomoSelectedTag: null,
  flomoSyncing: false,
  flomoImporting: false,

  toast: null,

  setWorkspace: (workspace) => set({ workspace }),
  loadDocument: (path, name, content, modifiedMs = null) =>
    set((s) => ({
      currentFilePath: path,
      currentFileName: name,
      markdown: content,
      docRevision: s.docRevision + 1,
      isDirty: false,
      lastSavedAt: path ? new Date().toLocaleTimeString('zh-CN', { hour12: false }) : null,
      lastKnownModifiedMs: modifiedMs ?? null,
      externalConflict: null,
    })),
  updateMarkdown: (content, markDirty = true) =>
    set((s) => ({
      markdown: content,
      isDirty: markDirty ? true : s.isDirty,
    })),
  markSaved: (path, name, modifiedMs) =>
    set((s) => ({
      currentFilePath: path ?? s.currentFilePath,
      currentFileName: name ?? s.currentFileName,
      isDirty: false,
      isSaving: false,
      lastSavedAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      lastKnownModifiedMs: modifiedMs !== undefined ? modifiedMs : s.lastKnownModifiedMs,
      externalConflict: null,
    })),
  setLastKnownModifiedMs: (lastKnownModifiedMs) => set({ lastKnownModifiedMs }),
  setExternalConflict: (externalConflict) => set({ externalConflict }),
  setSaving: (isSaving) => set({ isSaving }),
  setMode: (mode) => set({ mode }),
  toggleMode: () => set((s) => ({ mode: s.mode === 'wysiwyg' ? 'source' : 'wysiwyg' })),
  toggleLeftSidebar: () => set((s) => ({ leftSidebarOpen: !s.leftSidebarOpen })),
  setLeftSidebarTab: (leftSidebarTab) => set({ leftSidebarTab }),
  toggleRightSidebar: () => set((s) => ({ rightSidebarOpen: !s.rightSidebarOpen })),
  setRightSidebarOpen: (rightSidebarOpen) => set({ rightSidebarOpen }),
  toggleFocusMode: () => set((s) => ({ focusMode: !s.focusMode })),
  setFocusMode: (focusMode) => set({ focusMode }),
  setTheme: (theme) => {
    applyThemeToDocument(theme);
    set({ theme });
  },
  setFontPreset: (fontPreset) => {
    try {
      localStorage.setItem('fullhouse-font-preset', fontPreset);
    } catch {
      // ignore
    }
    set({ fontPreset });
  },
  setExportModalOpen: (exportModalOpen) => set({ exportModalOpen }),
  setFlomoSettingsOpen: (flomoSettingsOpen) => set({ flomoSettingsOpen }),
  setQuickSwitcherOpen: (quickSwitcherOpen) => set({ quickSwitcherOpen }),

  setFlomoMemos: (flomoMemos) => set({ flomoMemos }),
  setFlomoTags: (flomoTags) => set({ flomoTags }),
  setFlomoStats: (flomoStats) => set({ flomoStats }),
  setFlomoMcpConfig: (flomoMcpConfig) => set({ flomoMcpConfig }),
  setFlomoSearch: (flomoSearch) => set({ flomoSearch }),
  setFlomoSelectedTag: (flomoSelectedTag) => set({ flomoSelectedTag }),
  setFlomoSyncing: (flomoSyncing) => set({ flomoSyncing }),
  setFlomoImporting: (flomoImporting) => set({ flomoImporting }),

  showToast: (text, kind = 'info') => {
    if (toastTimer) window.clearTimeout(toastTimer);
    set({ toast: { id: Date.now(), kind, text } });
    toastTimer = window.setTimeout(() => {
      set({ toast: null });
    }, 3600);
  },
  clearToast: () => set({ toast: null }),
}));
