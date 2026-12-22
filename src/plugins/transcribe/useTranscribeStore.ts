import { create } from 'zustand';
import { api } from '../../lib/tauri';
import type {
  AsrDownloadProgress,
  AsrLanguage,
  AsrOutputFormat,
  AsrScenePreset,
  AsrStatus,
  AsrTranscribeProgress,
  AsrTranscribeSegment,
} from '../../types';

export interface TranscribeConfig {
  customMirrorPrefix: string;
  customEnginePath: string;
  customFfmpegPath: string;
  numThreads: number; // 0 = auto
}

interface TranscribeStore {
  modalOpen: boolean;
  status: AsrStatus | null;
  statusLoading: boolean;

  config: TranscribeConfig;
  configLoaded: boolean;

  downloading: boolean;
  downloadProgress: AsrDownloadProgress | null;

  selectedFilePath: string | null;
  language: AsrLanguage;
  outputFormat: AsrOutputFormat;
  scene: AsrScenePreset;

  transcribing: boolean;
  transcribeProgress: AsrTranscribeProgress | null;
  liveSegments: AsrTranscribeSegment[];
  resultMarkdown: string;
  lastStats: { durationSec: number; elapsedSec: number; segmentCount: number } | null;
  errorMsg: string | null;

  setModalOpen: (open: boolean) => void;
  loadConfigAndStatus: () => Promise<void>;
  refreshStatus: () => Promise<void>;
  updateConfig: (patch: Partial<TranscribeConfig>) => void;

  setDownloading: (v: boolean) => void;
  setDownloadProgress: (p: AsrDownloadProgress | null) => void;

  setSelectedFilePath: (path: string | null) => void;
  setLanguage: (lang: AsrLanguage) => void;
  setOutputFormat: (fmt: AsrOutputFormat) => void;
  setScene: (scene: AsrScenePreset) => void;

  setTranscribing: (v: boolean) => void;
  setTranscribeProgress: (p: AsrTranscribeProgress | null) => void;
  appendLiveSegment: (seg: AsrTranscribeSegment) => void;
  resetTranscriptionRun: () => void;
  setResultMarkdown: (md: string) => void;
  setLastStats: (
    stats: { durationSec: number; elapsedSec: number; segmentCount: number } | null
  ) => void;
  setErrorMsg: (msg: string | null) => void;
}

const DEFAULT_CONFIG: TranscribeConfig = {
  customMirrorPrefix: '',
  customEnginePath: '',
  customFfmpegPath: '',
  numThreads: 0,
};

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatDuration(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

const VALID_LANGUAGES: readonly AsrLanguage[] = ['auto', 'zh', 'en', 'yue', 'ja', 'ko'];
const VALID_FORMATS: readonly AsrOutputFormat[] = ['paragraphs', 'timestamps'];
const VALID_SCENES: readonly AsrScenePreset[] = ['standard', 'live', 'noisy'];

function parseLanguage(val: string | undefined): AsrLanguage {
  return VALID_LANGUAGES.includes(val as AsrLanguage) ? (val as AsrLanguage) : 'auto';
}

function parseOutputFormat(val: string | undefined): AsrOutputFormat {
  return VALID_FORMATS.includes(val as AsrOutputFormat) ? (val as AsrOutputFormat) : 'paragraphs';
}

function parseScene(val: string | undefined): AsrScenePreset {
  return VALID_SCENES.includes(val as AsrScenePreset) ? (val as AsrScenePreset) : 'standard';
}

export const useTranscribeStore = create<TranscribeStore>((set, get) => ({
  modalOpen: false,
  status: null,
  statusLoading: false,

  config: { ...DEFAULT_CONFIG },
  configLoaded: false,

  downloading: false,
  downloadProgress: null,

  selectedFilePath: null,
  language: 'auto',
  outputFormat: 'paragraphs',
  scene: 'standard',

  transcribing: false,
  transcribeProgress: null,
  liveSegments: [],
  resultMarkdown: '',
  lastStats: null,
  errorMsg: null,

  setModalOpen: (open) => set({ modalOpen: open }),

  loadConfigAndStatus: async () => {
    set({ statusLoading: true });
    try {
      let cfg = get().config;
      if (!get().configLoaded) {
        const raw = await api.getSettings();
        const threads = Number(raw['plugin.transcribe.numThreads'] || '0');
        cfg = {
          customMirrorPrefix: raw['plugin.transcribe.customMirrorPrefix'] || '',
          customEnginePath: raw['plugin.transcribe.customEnginePath'] || '',
          customFfmpegPath: raw['plugin.transcribe.customFfmpegPath'] || '',
          numThreads: Number.isFinite(threads) && threads >= 0 ? Math.min(16, Math.floor(threads)) : 0,
        };
        set({
          config: cfg,
          configLoaded: true,
          language: parseLanguage(raw['plugin.transcribe.language']),
          outputFormat: parseOutputFormat(raw['plugin.transcribe.outputFormat']),
          scene: parseScene(raw['plugin.transcribe.scene']),
        });
      }
      const status = await api.asrGetStatus({
        customEnginePath: cfg.customEnginePath || null,
        customFfmpegPath: cfg.customFfmpegPath || null,
      });
      set({ status, statusLoading: false });
    } catch {
      set({ statusLoading: false });
    }
  },

  refreshStatus: async () => {
    const cfg = get().config;
    set({ statusLoading: true });
    try {
      const status = await api.asrGetStatus({
        customEnginePath: cfg.customEnginePath || null,
        customFfmpegPath: cfg.customFfmpegPath || null,
      });
      set({ status, statusLoading: false });
    } catch {
      set({ statusLoading: false });
    }
  },

  updateConfig: (patch) => {
    const next = { ...get().config, ...patch };
    set({ config: next });
    if (patch.customMirrorPrefix !== undefined) {
      api.setSetting('plugin.transcribe.customMirrorPrefix', patch.customMirrorPrefix).catch(() => {});
    }
    if (patch.customEnginePath !== undefined) {
      api.setSetting('plugin.transcribe.customEnginePath', patch.customEnginePath).catch(() => {});
    }
    if (patch.customFfmpegPath !== undefined) {
      api.setSetting('plugin.transcribe.customFfmpegPath', patch.customFfmpegPath).catch(() => {});
    }
    if (patch.numThreads !== undefined) {
      api.setSetting('plugin.transcribe.numThreads', String(patch.numThreads)).catch(() => {});
    }
  },

  setDownloading: (v) => set({ downloading: v }),
  setDownloadProgress: (p) => set({ downloadProgress: p }),

  setSelectedFilePath: (path) => set({ selectedFilePath: path, errorMsg: null }),
  setLanguage: (lang) => {
    set({ language: lang });
    api.setSetting('plugin.transcribe.language', lang).catch(() => {});
  },
  setOutputFormat: (fmt) => {
    set({ outputFormat: fmt });
    api.setSetting('plugin.transcribe.outputFormat', fmt).catch(() => {});
  },
  setScene: (scene) => {
    set({ scene });
    api.setSetting('plugin.transcribe.scene', scene).catch(() => {});
  },

  setTranscribing: (v) => set({ transcribing: v }),
  setTranscribeProgress: (p) => set({ transcribeProgress: p }),
  appendLiveSegment: (seg) =>
    set((s) => ({ liveSegments: [...s.liveSegments, seg] })),
  resetTranscriptionRun: () =>
    set({
      liveSegments: [],
      resultMarkdown: '',
      lastStats: null,
      transcribeProgress: null,
      errorMsg: null,
    }),
  setResultMarkdown: (md) => set({ resultMarkdown: md }),
  setLastStats: (stats) => set({ lastStats: stats }),
  setErrorMsg: (msg) => set({ errorMsg: msg }),
}));
