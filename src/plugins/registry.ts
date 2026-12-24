import type { LineryPlugin } from './types';
import { flomoPlugin } from './flomo';
import { transcribePlugin } from './transcribe';
import { timerPlugin } from './timer';

export const BUILTIN_PLUGINS: LineryPlugin[] = [flomoPlugin, transcribePlugin, timerPlugin];

export function getEnabledPlugins(enabledMap: Record<string, boolean>): LineryPlugin[] {
  return BUILTIN_PLUGINS.filter((p) => enabledMap[p.id] ?? p.defaultEnabled);
}
