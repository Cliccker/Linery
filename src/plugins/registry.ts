import type { FullHousePlugin } from './types';
import { flomoPlugin } from './flomo';

export const BUILTIN_PLUGINS: FullHousePlugin[] = [flomoPlugin];

export function getEnabledPlugins(enabledMap: Record<string, boolean>): FullHousePlugin[] {
  return BUILTIN_PLUGINS.filter((p) => enabledMap[p.id] ?? p.defaultEnabled);
}
