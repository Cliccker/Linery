import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { api } from '../../lib/tauri';

export const TIMER_FOCUS_SETTING_KEY = 'plugin.timer.showInFocusMode';

interface TimerStore {
  running: boolean;
  accumulatedMs: number;
  startedAtMs: number | null;
  showInFocusMode: boolean;

  start: () => void;
  pause: () => void;
  toggle: () => void;
  reset: () => void;
  setShowInFocusMode: (enabled: boolean) => void;
  hydrateShowInFocusMode: (enabled: boolean) => void;
}

export const useTimerStore = create<TimerStore>((set, get) => ({
  running: false,
  accumulatedMs: 0,
  startedAtMs: null,
  showInFocusMode: true,

  start: () => {
    if (get().running) return;
    set({
      running: true,
      startedAtMs: Date.now(),
    });
  },

  pause: () => {
    const { running, startedAtMs, accumulatedMs } = get();
    if (!running) return;
    const delta = startedAtMs !== null ? Math.max(0, Date.now() - startedAtMs) : 0;
    set({
      running: false,
      accumulatedMs: accumulatedMs + delta,
      startedAtMs: null,
    });
  },

  toggle: () => {
    if (get().running) {
      get().pause();
    } else {
      get().start();
    }
  },

  reset: () =>
    set({
      running: false,
      accumulatedMs: 0,
      startedAtMs: null,
    }),

  setShowInFocusMode: (enabled) => {
    set({ showInFocusMode: enabled });
    api.setSetting(TIMER_FOCUS_SETTING_KEY, String(enabled)).catch(() => {});
  },

  hydrateShowInFocusMode: (enabled) => {
    set({ showInFocusMode: enabled });
  },
}));

export function formatElapsedMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function useElapsedMs(): number {
  const running = useTimerStore((s) => s.running);
  const accumulatedMs = useTimerStore((s) => s.accumulatedMs);
  const startedAtMs = useTimerStore((s) => s.startedAtMs);
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setTick((t) => (t + 1) % 1_000_000);
    }, 250);
    return () => window.clearInterval(timer);
  }, [running]);

  if (running && startedAtMs !== null) {
    return accumulatedMs + Math.max(0, Date.now() - startedAtMs);
  }
  return accumulatedMs;
}
