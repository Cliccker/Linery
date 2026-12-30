import { create } from 'zustand';
import { api, extractErrorMessage } from '../../lib/tauri';
import { computeWordStats } from '../../lib/markdown';
import { normalizePathForCompare, rebaseRenamedPath } from '../../lib/documentGuard';
import { useAppStore } from '../../stores/useAppStore';
import type {
  DocumentLifecyclePayload,
  DocumentSavedPayload,
} from '../types';
import type {
  DocumentVersionDetail,
  DocumentVersionMeta,
} from '../../types';
import {
  DEFAULT_HISTORY_PREFS,
  deserializeHistoryPrefs,
  HISTORY_PREFS_SETTING_KEY,
  normalizeLineEndings,
  serializeHistoryPrefs,
  shouldRecordAutoSnapshot,
  type HistoryPluginPrefs,
} from './historyModel';

export type HistoryViewMode = 'diff' | 'raw';
export type HistoryCompareTarget = 'current' | 'previous';

interface SnapshotGateEntry {
  lastAtMs: number;
  lastContent: string;
}

interface HistoryStoreState {
  prefs: HistoryPluginPrefs;
  trackedFilePath: string | null;
  versions: DocumentVersionMeta[];
  loading: boolean;
  savingManual: boolean;
  composerOpen: boolean;

  selectedVersionId: string | null;
  selectedDetail: DocumentVersionDetail | null;
  detailLoading: boolean;

  viewMode: HistoryViewMode;
  compareTarget: HistoryCompareTarget;
  onlyChanges: boolean;

  gateByNormPath: Record<string, SnapshotGateEntry>;

  hydrateFromSettings: (settings: Record<string, string>) => void;
  updatePrefs: (patch: Partial<HistoryPluginPrefs>) => void;
  setComposerOpen: (open: boolean) => void;
  setViewMode: (mode: HistoryViewMode) => void;
  setCompareTarget: (target: HistoryCompareTarget) => void;
  setOnlyChanges: (onlyChanges: boolean) => void;

  refreshVersions: (filePath: string | null) => Promise<void>;
  syncForLoadedDocument: (doc: DocumentLifecyclePayload) => Promise<void>;
  handleDocumentSaved: (doc: DocumentSavedPayload) => Promise<void>;
  handleEntryRenamed: (oldPath: string, newPath: string) => void;

  createManualVersion: (label?: string) => Promise<boolean>;
  selectVersion: (id: string) => Promise<void>;
  closePreview: () => void;
  updateVersionLabel: (id: string, label: string) => Promise<boolean>;
  deleteVersion: (id: string) => Promise<boolean>;
  prepareRestoreBackup: (targetContent: string) => Promise<boolean>;
  resetAllLocalState: () => void;
}

function getNormKey(path: string | null): string {
  return path ? normalizePathForCompare(path) : '';
}

export const useHistoryStore = create<HistoryStoreState>((set, get) => ({
  prefs: { ...DEFAULT_HISTORY_PREFS },
  trackedFilePath: null,
  versions: [],
  loading: false,
  savingManual: false,
  composerOpen: false,

  selectedVersionId: null,
  selectedDetail: null,
  detailLoading: false,

  viewMode: 'diff',
  compareTarget: 'current',
  onlyChanges: false,

  gateByNormPath: {},

  hydrateFromSettings: (settings) => {
    const prefs = deserializeHistoryPrefs(settings[HISTORY_PREFS_SETTING_KEY]);
    set({ prefs });
  },

  updatePrefs: (patch) => {
    const nextPrefs: HistoryPluginPrefs = { ...get().prefs, ...patch };
    set({ prefs: nextPrefs });
    api.setSetting(HISTORY_PREFS_SETTING_KEY, serializeHistoryPrefs(nextPrefs)).catch(() => {});
  },

  setComposerOpen: (composerOpen) => set({ composerOpen }),
  setViewMode: (viewMode) => set({ viewMode }),
  setCompareTarget: (compareTarget) => set({ compareTarget }),
  setOnlyChanges: (onlyChanges) => set({ onlyChanges }),

  refreshVersions: async (filePath) => {
    if (!filePath) {
      set({ versions: [], loading: false, trackedFilePath: null });
      return;
    }
    const targetNorm = getNormKey(filePath);
    set({ loading: true });
    try {
      const list = await api.historyListVersions(filePath, 150);
      if (getNormKey(useAppStore.getState().currentFilePath) !== targetNorm) {
        return;
      }
      set({ versions: list, loading: false, trackedFilePath: filePath });
    } catch {
      if (getNormKey(useAppStore.getState().currentFilePath) === targetNorm) {
        set({ loading: false });
      }
    }
  },

  syncForLoadedDocument: async (doc) => {
    const prevNorm = getNormKey(get().trackedFilePath);
    const nextNorm = getNormKey(doc.path);

    if (prevNorm !== nextNorm) {
      get().closePreview();
      set({ composerOpen: false });
    }

    if (!doc.path) {
      set({ trackedFilePath: null, versions: [], loading: false });
      return;
    }

    set({ trackedFilePath: doc.path, loading: true });
    try {
      let list = await api.historyListVersions(doc.path, 150);
      if (getNormKey(useAppStore.getState().currentFilePath) !== nextNorm) {
        return;
      }

      const { prefs } = get();
      if (!doc.isDirty && doc.content.trim().length > 0 && prefs.autoIntervalMin > 0) {
        const outcome = await api.historyRecordVersion({
          filePath: doc.path,
          fileName: doc.name,
          content: doc.content,
          wordCount: computeWordStats(doc.content).totalWords,
          source: 'auto',
          maxAutoVersions: prefs.maxVersionsPerDoc,
        });
        if (getNormKey(useAppStore.getState().currentFilePath) !== nextNorm) {
          return;
        }
        set((s) => ({
          gateByNormPath: {
            ...s.gateByNormPath,
            [nextNorm]: { lastAtMs: Date.now(), lastContent: doc.content },
          },
        }));
        if (outcome.status === 'inserted') {
          list = await api.historyListVersions(doc.path, 150);
        }
      }

      if (getNormKey(useAppStore.getState().currentFilePath) === nextNorm) {
        set({ versions: list, loading: false, trackedFilePath: doc.path });
      }
    } catch {
      if (getNormKey(useAppStore.getState().currentFilePath) === nextNorm) {
        set({ loading: false });
      }
    }
  },

  handleDocumentSaved: async (doc) => {
    const normPath = getNormKey(doc.path);
    if (!normPath) return;

    const { prefs, gateByNormPath } = get();
    const gate = gateByNormPath[normPath];
    const nowMs = Date.now();

    const shouldRecord = shouldRecordAutoSnapshot({
      source: doc.source,
      autoIntervalMin: prefs.autoIntervalMin,
      lastSnapshotAtMs: gate?.lastAtMs ?? null,
      nowMs,
      lastContent: gate?.lastContent ?? null,
      nextContent: doc.content,
    });
    if (!shouldRecord) return;

    try {
      const outcome = await api.historyRecordVersion({
        filePath: doc.path,
        fileName: doc.name,
        content: doc.content,
        wordCount: computeWordStats(doc.content).totalWords,
        source: 'auto',
        maxAutoVersions: prefs.maxVersionsPerDoc,
      });
      set((s) => ({
        gateByNormPath: {
          ...s.gateByNormPath,
          [normPath]: { lastAtMs: nowMs, lastContent: doc.content },
        },
      }));
      if (
        outcome.status !== 'skipped' &&
        getNormKey(useAppStore.getState().currentFilePath) === normPath
      ) {
        await get().refreshVersions(doc.path);
      }
    } catch {
      // Silent failure on automatic background snapshot; never interrupt writing
    }
  },

  handleEntryRenamed: (oldPath, newPath) => {
    const state = get();
    const nextGate: Record<string, SnapshotGateEntry> = {};
    const oldNorm = normalizePathForCompare(oldPath);

    for (const [k, val] of Object.entries(state.gateByNormPath)) {
      if (k === oldNorm) {
        nextGate[normalizePathForCompare(newPath)] = val;
      } else {
        const rebased = rebaseRenamedPath(k, oldPath, newPath);
        nextGate[rebased ? normalizePathForCompare(rebased) : k] = val;
      }
    }

    const rebasedTracked = state.trackedFilePath
      ? rebaseRenamedPath(state.trackedFilePath, oldPath, newPath)
      : null;

    set({
      gateByNormPath: nextGate,
      trackedFilePath: rebasedTracked ?? state.trackedFilePath,
    });

    const activePath = useAppStore.getState().currentFilePath;
    if (rebasedTracked && activePath && getNormKey(activePath) === getNormKey(rebasedTracked)) {
      void get().refreshVersions(activePath);
    }
  },

  createManualVersion: async (label) => {
    const appState = useAppStore.getState();
    const showToast = appState.showToast;
    if (!appState.currentFilePath) {
      showToast('请先将文档保存到本地，再保存历史版本', 'info');
      return false;
    }

    const targetPath = appState.currentFilePath;
    const normPath = getNormKey(targetPath);
    set({ savingManual: true });
    try {
      const outcome = await api.historyRecordVersion({
        filePath: targetPath,
        fileName: appState.currentFileName,
        content: appState.markdown,
        wordCount: computeWordStats(appState.markdown).totalWords,
        source: 'manual',
        label: label?.trim() || null,
        maxAutoVersions: get().prefs.maxVersionsPerDoc,
      });
      set((s) => ({
        savingManual: false,
        composerOpen: false,
        gateByNormPath: {
          ...s.gateByNormPath,
          [normPath]: { lastAtMs: Date.now(), lastContent: appState.markdown },
        },
      }));
      await get().refreshVersions(targetPath);
      const savedVersionId = outcome.version?.id;
      if (savedVersionId && get().selectedVersionId === savedVersionId) {
        const detail = await api.historyGetVersion(savedVersionId).catch(() => null);
        if (detail && get().selectedVersionId === detail.id) {
          set({ selectedDetail: detail });
        }
      }
      showToast(
        outcome.status === 'upgraded' ? '已为当前版本更新备注' : '已保存当前版本',
        'success'
      );
      return true;
    } catch (err) {
      set({ savingManual: false });
      showToast(`保存版本失败：${extractErrorMessage(err)}`, 'error');
      return false;
    }
  },

  selectVersion: async (id) => {
    set({ selectedVersionId: id, detailLoading: true, selectedDetail: null });
    useAppStore.getState().setCenterOverlayOwner('history');
    try {
      const detail = await api.historyGetVersion(id);
      if (get().selectedVersionId !== id) return;
      set({ selectedDetail: detail, detailLoading: false });
    } catch (err) {
      if (get().selectedVersionId !== id) return;
      set({ detailLoading: false });
      get().closePreview();
      useAppStore.getState().showToast(`读取历史版本失败：${extractErrorMessage(err)}`, 'error');
    }
  },

  closePreview: () => {
    set({ selectedVersionId: null, selectedDetail: null, detailLoading: false });
    if (useAppStore.getState().centerOverlayOwner === 'history') {
      useAppStore.getState().setCenterOverlayOwner(null);
    }
  },

  updateVersionLabel: async (id, label) => {
    try {
      const updated = await api.historyUpdateLabel(id, label.trim() || null);
      set((s) => ({
        versions: s.versions.map((v) => (v.id === id ? updated : v)),
        selectedDetail:
          s.selectedDetail && s.selectedDetail.id === id
            ? { ...s.selectedDetail, label: updated.label }
            : s.selectedDetail,
      }));
      useAppStore.getState().showToast(updated.label ? '已更新版本备注' : '已清除版本备注', 'success');
      return true;
    } catch (err) {
      useAppStore.getState().showToast(`更新备注失败：${extractErrorMessage(err)}`, 'error');
      return false;
    }
  },

  deleteVersion: async (id) => {
    try {
      const deleted = await api.historyDeleteVersion(id);
      if (!deleted) return false;
      const wasSelected = get().selectedVersionId === id;
      if (wasSelected) {
        get().closePreview();
      }
      const currentPath = useAppStore.getState().currentFilePath;
      if (currentPath) {
        await get().refreshVersions(currentPath);
      } else {
        set((s) => ({ versions: s.versions.filter((v) => v.id !== id) }));
      }
      const activeSelectedId = get().selectedVersionId;
      const activeDetail = get().selectedDetail;
      if (
        !wasSelected &&
        activeSelectedId &&
        (activeDetail?.prevVersionId === id || activeDetail === null)
      ) {
        const refreshed = await api.historyGetVersion(activeSelectedId).catch(() => null);
        if (refreshed && get().selectedVersionId === activeSelectedId) {
          set({ selectedDetail: refreshed, detailLoading: false });
        }
      }
      useAppStore.getState().showToast('已删除该历史版本', 'info');
      return true;
    } catch (err) {
      useAppStore.getState().showToast(`删除版本失败：${extractErrorMessage(err)}`, 'error');
      return false;
    }
  },

  prepareRestoreBackup: async (targetContent) => {
    const appState = useAppStore.getState();
    if (
      !appState.currentFilePath ||
      appState.markdown.trim().length === 0 ||
      normalizeLineEndings(appState.markdown) === normalizeLineEndings(targetContent)
    ) {
      return false;
    }
    try {
      const outcome = await api.historyRecordVersion({
        filePath: appState.currentFilePath,
        fileName: appState.currentFileName,
        content: appState.markdown,
        wordCount: computeWordStats(appState.markdown).totalWords,
        source: 'restore_backup',
        label: '恢复前自动备份',
        maxAutoVersions: get().prefs.maxVersionsPerDoc,
      });
      return outcome.status === 'inserted';
    } catch {
      return false;
    }
  },

  resetAllLocalState: () => {
    get().closePreview();
    set({
      versions: [],
      composerOpen: false,
      gateByNormPath: {},
    });
  },
}));
