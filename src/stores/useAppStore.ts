import { create } from 'zustand';
import type {
  AppPreferences,
  EditorMode,
  FlomoMcpConfig,
  FlomoMemo,
  FlomoStats,
  FlomoTagCount,
  FontPreset,
  RecoveryNotice,
  SettingsTab,
  SkinId,
  ThemePreference,
  UpdateCheckResult,
  UpdateDialogSource,
  UpdaterEnvInfo,
  WorkspaceSnapshot,
} from '../types';
import { applyMarkSaved, applyRebaseDocumentPath, type SaveSnapshotMeta } from '../lib/documentGuard';
import { DEFAULT_SKIN_ID, isSkinId, SKIN_STORAGE_KEY } from '../lib/skins';

export const DEFAULT_EDITOR_LINE_HEIGHT = 1.82;
export const DEFAULT_EDITOR_PAGE_WIDTH = 720;

export const EDITOR_LINE_HEIGHT_RANGE = {
  min: 1.3,
  max: 2.4,
  step: 0.02,
} as const;

export const EDITOR_PAGE_WIDTH_RANGE = {
  min: 520,
  max: 1120,
  step: 10,
} as const;

export function clampEditorLineHeight(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_EDITOR_LINE_HEIGHT;
  const clamped = Math.min(
    EDITOR_LINE_HEIGHT_RANGE.max,
    Math.max(EDITOR_LINE_HEIGHT_RANGE.min, value)
  );
  return Math.round(clamped * 100) / 100;
}

export function clampEditorPageWidth(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_EDITOR_PAGE_WIDTH;
  const clamped = Math.min(
    EDITOR_PAGE_WIDTH_RANGE.max,
    Math.max(EDITOR_PAGE_WIDTH_RANGE.min, value)
  );
  return Math.round(clamped);
}

export interface TypographyDraft {
  lineHeight: number;
  pageWidth: number;
}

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
  sessionHydrated: boolean;
  recoveryNotice: RecoveryNotice | null;

  // Editor & UI
  mode: EditorMode;
  leftSidebarOpen: boolean;
  leftSidebarTab: 'files' | 'outline';
  rightSidebarOpen: boolean;
  focusMode: boolean;
  skin: SkinId;
  theme: ThemePreference;
  fontPreset: FontPreset;
  exportModalOpen: boolean;
  settingsModalOpen: boolean;
  settingsTab: SettingsTab;
  quickSwitcherOpen: boolean;
  typographyAdjusting: boolean;
  typographyDraft: TypographyDraft | null;

  // Unified App Preferences & Plugins
  preferences: AppPreferences;
  enabledPlugins: Record<string, boolean>;

  // Auto-Updater State
  updaterEnv: UpdaterEnvInfo | null;
  updateModalOpen: boolean;
  updateModalSource: UpdateDialogSource;
  updateChecking: boolean;
  updateInfo: UpdateCheckResult | null;
  updateCheckError: string | null;

  // Flomo Plugin State
  flomoMemos: FlomoMemo[];
  flomoTags: FlomoTagCount[];
  flomoStats: FlomoStats | null;
  flomoMcpConfig: FlomoMcpConfig | null;
  flomoSearch: string;
  flomoSelectedTag: string | null;
  flomoSyncing: boolean;
  flomoImporting: boolean;
  flomoComposerOpen: boolean;
  flomoComposerDraft: string;

  // Toast
  toast: ToastMessage | null;

  // Actions
  setWorkspace: (ws: WorkspaceSnapshot | null) => void;
  loadDocument: (
    path: string | null,
    name: string,
    content: string,
    modifiedMs?: number | null,
    opts?: { markDirty?: boolean; recoveryNotice?: RecoveryNotice | null }
  ) => void;
  updateMarkdown: (content: string, markDirty?: boolean) => void;
  markSaved: (
    path?: string,
    name?: string,
    modifiedMs?: number | null,
    snapshot?: SaveSnapshotMeta
  ) => void;
  rebaseDocumentPath: (path: string, name?: string) => void;
  setLastKnownModifiedMs: (ms: number | null) => void;
  setExternalConflict: (conflict: ExternalConflict | null) => void;
  setSessionHydrated: (hydrated: boolean) => void;
  setRecoveryNotice: (notice: RecoveryNotice | null) => void;
  setSaving: (saving: boolean) => void;
  setMode: (mode: EditorMode) => void;
  toggleMode: () => void;
  toggleLeftSidebar: () => void;
  setLeftSidebarTab: (tab: 'files' | 'outline') => void;
  toggleRightSidebar: () => void;
  setRightSidebarOpen: (open: boolean) => void;
  toggleFocusMode: () => void;
  setFocusMode: (focus: boolean) => void;
  setSkin: (skin: SkinId) => void;
  setTheme: (theme: ThemePreference) => void;
  setFontPreset: (preset: FontPreset) => void;
  setExportModalOpen: (open: boolean) => void;
  openSettingsModal: (tab?: SettingsTab) => void;
  setSettingsModalOpen: (open: boolean) => void;
  setSettingsTab: (tab: SettingsTab) => void;
  setQuickSwitcherOpen: (open: boolean) => void;
  startTypographyAdjust: () => void;
  updateTypographyDraft: (patch: Partial<TypographyDraft>) => void;
  resetTypographyDraft: () => void;
  commitTypographyAdjust: () => TypographyDraft | null;
  cancelTypographyAdjust: () => void;

  setPreferences: (patch: Partial<AppPreferences>) => void;
  setPluginEnabled: (pluginId: string, enabled: boolean) => void;
  hydratePlugins: (map: Record<string, boolean>) => void;

  setUpdaterEnv: (env: UpdaterEnvInfo) => void;
  setUpdateModalOpen: (open: boolean) => void;
  beginUpdateCheck: (source: UpdateDialogSource) => void;
  completeUpdateCheck: (result: UpdateCheckResult, source: UpdateDialogSource) => void;
  failUpdateCheck: (errorMessage: string, source: UpdateDialogSource) => void;

  setFlomoMemos: (memos: FlomoMemo[]) => void;
  setFlomoTags: (tags: FlomoTagCount[]) => void;
  setFlomoStats: (stats: FlomoStats | null) => void;
  setFlomoMcpConfig: (cfg: FlomoMcpConfig | null) => void;
  setFlomoSearch: (q: string) => void;
  setFlomoSelectedTag: (tag: string | null) => void;
  setFlomoSyncing: (v: boolean) => void;
  setFlomoImporting: (v: boolean) => void;
  openFlomoComposer: (initialText?: string) => void;
  setFlomoComposerOpen: (open: boolean) => void;
  setFlomoComposerDraft: (text: string) => void;

  showToast: (text: string, kind?: 'info' | 'success' | 'error') => void;
  clearToast: () => void;
}

export const DEFAULT_MODE_STORAGE_KEY = 'linery-default-mode';

export function getInitialMode(
  storage?: Pick<Storage, 'getItem'> | null
): EditorMode {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    const saved = store?.getItem(DEFAULT_MODE_STORAGE_KEY);
    if (saved === 'source' || saved === 'wysiwyg') return saved;
  } catch {
    // ignore
  }
  return 'wysiwyg';
}

export function persistDefaultMode(
  mode: EditorMode,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    store?.setItem(DEFAULT_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore
  }
}

function getInitialTheme(): ThemePreference {
  try {
    const saved =
      localStorage.getItem('linery-color-scheme') ??
      localStorage.getItem('fullhouse-color-scheme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore
  }
  return 'system';
}

export function getInitialSkin(
  storage?: Pick<Storage, 'getItem'> | null
): SkinId {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    const saved = store?.getItem(SKIN_STORAGE_KEY);
    if (isSkinId(saved)) return saved;
  } catch {
    // ignore
  }
  return DEFAULT_SKIN_ID;
}

export function applySkinToDocument(
  skin: SkinId,
  storage?: Pick<Storage, 'setItem' | 'removeItem'> | null
) {
  if (typeof document !== 'undefined') {
    if (skin === DEFAULT_SKIN_ID) {
      document.documentElement.dataset.skin = DEFAULT_SKIN_ID;
    } else {
      document.documentElement.dataset.skin = skin;
    }
  }
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    if (skin === DEFAULT_SKIN_ID) {
      store?.removeItem(SKIN_STORAGE_KEY);
    } else {
      store?.setItem(SKIN_STORAGE_KEY, skin);
    }
  } catch {
    // ignore
  }
}

function getInitialFont(): FontPreset {
  try {
    const saved =
      localStorage.getItem('linery-font-preset') ??
      localStorage.getItem('fullhouse-font-preset');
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
      localStorage.removeItem('linery-color-scheme');
      localStorage.removeItem('fullhouse-color-scheme');
    } else {
      localStorage.setItem('linery-color-scheme', theme);
    }
  } catch {
    // ignore
  }
}

let toastTimer: number | null = null;

const INITIAL_MODE = getInitialMode();
const INITIAL_SKIN = getInitialSkin();
if (typeof document !== 'undefined') {
  document.documentElement.dataset.skin = INITIAL_SKIN;
}

export const useAppStore = create<AppStore>((set, get) => ({
  workspace: null,
  currentFilePath: null,
  currentFileName: '未命名草稿.md',
  markdown: '',
  docRevision: 1,
  isDirty: false,
  isSaving: false,
  lastSavedAt: null,
  lastKnownModifiedMs: null,
  externalConflict: null,
  sessionHydrated: false,
  recoveryNotice: null,

  mode: INITIAL_MODE,
  leftSidebarOpen: true,
  leftSidebarTab: 'files',
  rightSidebarOpen: false,
  focusMode: false,
  skin: INITIAL_SKIN,
  theme: getInitialTheme(),
  fontPreset: getInitialFont(),
  exportModalOpen: false,
  settingsModalOpen: false,
  settingsTab: 'general',
  quickSwitcherOpen: false,
  typographyAdjusting: false,
  typographyDraft: null,

  preferences: {
    defaultMode: INITIAL_MODE,
    autoSaveEnabled: true,
    autoSaveDelayMs: 1200,
    autoCheckUpdate: true,
    editorLineHeight: DEFAULT_EDITOR_LINE_HEIGHT,
    editorPageWidth: DEFAULT_EDITOR_PAGE_WIDTH,
    pandocPath: '',
    pandocDefaultFormat: 'docx',
    pandocDefaultToc: false,
    pandocDefaultNumberSections: false,
    pandocDefaultEmbedPaperCss: true,
    pandocDefaultPdfEngine: '',
    pandocDefaultReferenceDoc: '',
    pandocDefaultExtraArgs: '',
  },
  enabledPlugins: {
    flomo: false,
  },

  updaterEnv: null,
  updateModalOpen: false,
  updateModalSource: 'startup',
  updateChecking: false,
  updateInfo: null,
  updateCheckError: null,

  flomoMemos: [],
  flomoTags: [],
  flomoStats: null,
  flomoMcpConfig: null,
  flomoSearch: '',
  flomoSelectedTag: null,
  flomoSyncing: false,
  flomoImporting: false,
  flomoComposerOpen: false,
  flomoComposerDraft: '',

  toast: null,

  setWorkspace: (workspace) => set({ workspace }),
  loadDocument: (path, name, content, modifiedMs = null, opts) =>
    set((s) => {
      const markDirty = opts?.markDirty ?? false;
      return {
        currentFilePath: path,
        currentFileName: name,
        markdown: content,
        docRevision: s.docRevision + 1,
        isDirty: markDirty,
        lastSavedAt:
          path && !markDirty ? new Date().toLocaleTimeString('zh-CN', { hour12: false }) : null,
        lastKnownModifiedMs: modifiedMs ?? null,
        externalConflict: null,
        recoveryNotice: opts?.recoveryNotice ?? null,
      };
    }),
  updateMarkdown: (content, markDirty = true) =>
    set((s) => ({
      markdown: content,
      isDirty: markDirty ? true : s.isDirty,
    })),
  markSaved: (path, name, modifiedMs, snapshot) =>
    set((s) => {
      const next = applyMarkSaved(s, {
        path,
        name,
        modifiedMs,
        savedAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        snapshot,
      });
      return next.isDirty ? next : { ...next, recoveryNotice: null };
    }),
  rebaseDocumentPath: (path, name) =>
    set((s) => applyRebaseDocumentPath(s, path, name)),
  setLastKnownModifiedMs: (lastKnownModifiedMs) => set({ lastKnownModifiedMs }),
  setExternalConflict: (externalConflict) => set({ externalConflict }),
  setSessionHydrated: (sessionHydrated) => set({ sessionHydrated }),
  setRecoveryNotice: (recoveryNotice) => set({ recoveryNotice }),
  setSaving: (isSaving) => set({ isSaving }),
  setMode: (mode) => set({ mode }),
  toggleMode: () => set((s) => ({ mode: s.mode === 'wysiwyg' ? 'source' : 'wysiwyg' })),
  toggleLeftSidebar: () => set((s) => ({ leftSidebarOpen: !s.leftSidebarOpen })),
  setLeftSidebarTab: (leftSidebarTab) => set({ leftSidebarTab }),
  toggleRightSidebar: () => set((s) => ({ rightSidebarOpen: !s.rightSidebarOpen })),
  setRightSidebarOpen: (rightSidebarOpen) => set({ rightSidebarOpen }),
  toggleFocusMode: () => set((s) => ({ focusMode: !s.focusMode })),
  setFocusMode: (focusMode) => set({ focusMode }),
  setSkin: (skin) => {
    const normalized = isSkinId(skin) ? skin : DEFAULT_SKIN_ID;
    applySkinToDocument(normalized);
    set({ skin: normalized });
  },
  setTheme: (theme) => {
    applyThemeToDocument(theme);
    set({ theme });
  },
  setFontPreset: (fontPreset) => {
    try {
      localStorage.setItem('linery-font-preset', fontPreset);
    } catch {
      // ignore
    }
    set({ fontPreset });
  },
  setExportModalOpen: (exportModalOpen) => set({ exportModalOpen }),
  openSettingsModal: (tab) =>
    set((s) => ({
      settingsModalOpen: true,
      settingsTab: tab ?? s.settingsTab,
      typographyAdjusting: false,
      typographyDraft: null,
    })),
  setSettingsModalOpen: (settingsModalOpen) => set({ settingsModalOpen }),
  setSettingsTab: (settingsTab) => set({ settingsTab }),
  setQuickSwitcherOpen: (quickSwitcherOpen) => set({ quickSwitcherOpen }),
  startTypographyAdjust: () =>
    set((s) => ({
      settingsModalOpen: false,
      typographyAdjusting: true,
      typographyDraft: {
        lineHeight: s.preferences.editorLineHeight,
        pageWidth: s.preferences.editorPageWidth,
      },
    })),
  updateTypographyDraft: (patch) =>
    set((s) => {
      if (!s.typographyDraft) return s;
      return {
        typographyDraft: {
          lineHeight:
            patch.lineHeight !== undefined
              ? clampEditorLineHeight(patch.lineHeight)
              : s.typographyDraft.lineHeight,
          pageWidth:
            patch.pageWidth !== undefined
              ? clampEditorPageWidth(patch.pageWidth)
              : s.typographyDraft.pageWidth,
        },
      };
    }),
  resetTypographyDraft: () =>
    set((s) =>
      s.typographyAdjusting
        ? {
            typographyDraft: {
              lineHeight: DEFAULT_EDITOR_LINE_HEIGHT,
              pageWidth: DEFAULT_EDITOR_PAGE_WIDTH,
            },
          }
        : s
    ),
  commitTypographyAdjust: () => {
    const draft = get().typographyDraft;
    if (!draft) {
      set({ typographyAdjusting: false, typographyDraft: null });
      return null;
    }
    const committed: TypographyDraft = {
      lineHeight: clampEditorLineHeight(draft.lineHeight),
      pageWidth: clampEditorPageWidth(draft.pageWidth),
    };
    set((s) => ({
      preferences: {
        ...s.preferences,
        editorLineHeight: committed.lineHeight,
        editorPageWidth: committed.pageWidth,
      },
      typographyAdjusting: false,
      typographyDraft: null,
    }));
    return committed;
  },
  cancelTypographyAdjust: () =>
    set({
      typographyAdjusting: false,
      typographyDraft: null,
    }),

  setPreferences: (patch) => {
    if (patch.defaultMode === 'wysiwyg' || patch.defaultMode === 'source') {
      persistDefaultMode(patch.defaultMode);
    }
    set((s) => ({
      preferences: { ...s.preferences, ...patch },
    }));
  },
  setPluginEnabled: (pluginId, enabled) =>
    set((s) => ({
      enabledPlugins: { ...s.enabledPlugins, [pluginId]: enabled },
    })),
  hydratePlugins: (map) =>
    set((s) => ({
      enabledPlugins: { ...s.enabledPlugins, ...map },
    })),

  setUpdaterEnv: (updaterEnv) => set({ updaterEnv }),
  setUpdateModalOpen: (updateModalOpen) => set({ updateModalOpen }),
  beginUpdateCheck: (source) =>
    set((s) => ({
      updateChecking: true,
      updateCheckError: null,
      updateModalSource: source,
      updateModalOpen: source === 'manual' ? true : s.updateModalOpen,
    })),
  completeUpdateCheck: (result, source) =>
    set((s) => ({
      updateChecking: false,
      updateInfo: result,
      updateCheckError: null,
      updateModalSource: source,
      updateModalOpen:
        source === 'manual' ? true : result.available ? true : s.updateModalOpen,
    })),
  failUpdateCheck: (errorMessage, source) =>
    set((s) => ({
      updateChecking: false,
      updateCheckError: errorMessage,
      updateModalSource: source,
      updateModalOpen: source === 'manual' ? true : s.updateModalOpen,
    })),

  setFlomoMemos: (flomoMemos) => set({ flomoMemos }),
  setFlomoTags: (flomoTags) => set({ flomoTags }),
  setFlomoStats: (flomoStats) => set({ flomoStats }),
  setFlomoMcpConfig: (flomoMcpConfig) => set({ flomoMcpConfig }),
  setFlomoSearch: (flomoSearch) => set({ flomoSearch }),
  setFlomoSelectedTag: (flomoSelectedTag) => set({ flomoSelectedTag }),
  setFlomoSyncing: (flomoSyncing) => set({ flomoSyncing }),
  setFlomoImporting: (flomoImporting) => set({ flomoImporting }),
  openFlomoComposer: (initialText = '') =>
    set({ flomoComposerOpen: true, flomoComposerDraft: initialText }),
  setFlomoComposerOpen: (flomoComposerOpen) => set({ flomoComposerOpen }),
  setFlomoComposerDraft: (flomoComposerDraft) => set({ flomoComposerDraft }),

  showToast: (text, kind = 'info') => {
    if (toastTimer) window.clearTimeout(toastTimer);
    set({ toast: { id: Date.now(), kind, text } });
    toastTimer = window.setTimeout(() => {
      toastTimer = null;
      set({ toast: null });
    }, kind === 'error' ? 6000 : 3600);
  },
  clearToast: () => {
    if (toastTimer) {
      window.clearTimeout(toastTimer);
      toastTimer = null;
    }
    set({ toast: null });
  },
}));
