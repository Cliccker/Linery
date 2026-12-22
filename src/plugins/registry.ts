import type { LineryPlugin } from './types';
import { flomoPlugin } from './flomo';
import { transcribePlugin } from './transcribe';

export const BUILTIN_PLUGINS: LineryPlugin[] = [flomoPlugin, transcribePlugin];

export function getEnabledPlugins(enabledMap: Record<string, boolean>): LineryPlugin[] {
  return BUILTIN_PLUGINS.filter((p) => enabledMap[p.id] ?? p.defaultEnabled);
}
