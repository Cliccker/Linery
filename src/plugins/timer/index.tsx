import { lazy } from 'react';
import { Timer } from 'lucide-react';
import type { LineryPlugin } from '../types';
import { TIMER_FOCUS_SETTING_KEY, useTimerStore } from './useTimerStore';

const LazyTimerPluginSettings = lazy(() =>
  import('./TimerPluginSettings').then((m) => ({ default: m.TimerPluginSettings }))
);
const LazyTimerStatusBarWidget = lazy(() =>
  import('./TimerStatusBarWidget').then((m) => ({ default: m.TimerStatusBarWidget }))
);
const LazyTimerFocusWidget = lazy(() =>
  import('./TimerStatusBarWidget').then((m) => ({ default: m.TimerFocusWidget }))
);

export const timerPlugin: LineryPlugin = {
  id: 'timer',
  name: '计时器',
  description:
    '在底部状态栏提供极简正向计时器，支持随时启动、暂停与重置，不保存历史记录。',
  version: '0.1.0',
  defaultEnabled: false,
  Icon: Timer,
  StatusBarWidgets: LazyTimerStatusBarWidget,
  FocusWidgets: LazyTimerFocusWidget,
  SettingsSection: LazyTimerPluginSettings,
  hydrateSettings: (settings) => {
    if (settings[TIMER_FOCUS_SETTING_KEY] !== undefined) {
      useTimerStore
        .getState()
        .hydrateShowInFocusMode(settings[TIMER_FOCUS_SETTING_KEY] !== 'false');
    }
  },
  onDisable: () => {
    useTimerStore.getState().reset();
  },
};
