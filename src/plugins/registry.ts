import type { LineryPlugin } from './types';
import { flomoPlugin } from './flomo';

export const BUILTIN_PLUGINS: LineryPlugin[] = [flomoPlugin];

export function getEnabledPlugins(enabledMap: Record<string, boolean>): LineryPlugin[] {
  return BUILTIN_PLUGINS.filter((p) => enabledMap[p.id] ?? p.defaultEnabled);
}
