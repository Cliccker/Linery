import { create } from 'zustand';
import { api } from '../../lib/tauri';
import {
  DEFAULT_DIALOGUE_PREFS,
  deserializeBoxRect,
  deserializePrefs,
  serializeBoxRect,
  serializePrefs,
  type DialogueBoxRect,
  type DialoguePrefs,
} from './dialogueModel';

export const DIALOGUE_PREFS_SETTING_KEY = 'plugin.dialogue.prefs';
export const DIALOGUE_LAYOUT_SETTING_KEY = 'plugin.dialogue.layout';

let layoutPersistTimer: number | null = null;

function schedulePersistLayout(rect: DialogueBoxRect | null) {
  if (layoutPersistTimer !== null) {
    window.clearTimeout(layoutPersistTimer);
  }
  layoutPersistTimer = window.setTimeout(() => {
    layoutPersistTimer = null;
    api
      .setSetting(DIALOGUE_LAYOUT_SETTING_KEY, rect ? serializeBoxRect(rect) : '')
      .catch(() => {});
  }, 240);
}

interface DialogueStore {
  open: boolean;
  boxRect: DialogueBoxRect | null;
  prefs: DialoguePrefs;

  openBox: () => void;
  closeBox: () => void;
  toggleBox: () => void;
  setBoxRect: (rect: DialogueBoxRect, persist?: boolean) => void;
  resetBoxRect: () => void;
  updatePrefs: (patch: Partial<DialoguePrefs>) => void;
  hydrateFromSettings: (settings: Record<string, string>) => void;
}

export const useDialogueStore = create<DialogueStore>((set) => ({
  open: false,
  boxRect: null,
  prefs: { ...DEFAULT_DIALOGUE_PREFS },

  openBox: () => set({ open: true }),
  closeBox: () => set({ open: false }),
  toggleBox: () => set((s) => ({ open: !s.open })),

  setBoxRect: (boxRect, persist = true) => {
    set({ boxRect });
    if (persist) {
      schedulePersistLayout(boxRect);
    }
  },

  resetBoxRect: () => {
    set({ boxRect: null });
    schedulePersistLayout(null);
  },

  updatePrefs: (patch) => {
    set((s) => {
      const nextPrefs = { ...s.prefs, ...patch };
      api.setSetting(DIALOGUE_PREFS_SETTING_KEY, serializePrefs(nextPrefs)).catch(() => {});
      return { prefs: nextPrefs };
    });
  },

  hydrateFromSettings: (settings) => {
    const prefs = deserializePrefs(settings[DIALOGUE_PREFS_SETTING_KEY]);
    const boxRect = deserializeBoxRect(settings[DIALOGUE_LAYOUT_SETTING_KEY]);
    set({ prefs, boxRect });
  },
}));
