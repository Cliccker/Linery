import type { DocumentSaveSource } from '../types';

export const HISTORY_PREFS_SETTING_KEY = 'plugin.history.prefs';

export type AutoSnapshotIntervalMin = 0 | 1 | 5 | 10 | 15 | 30;
export type MaxAutoVersionsCap = 20 | 50 | 100 | 200;

export interface HistoryPluginPrefs {
  autoIntervalMin: AutoSnapshotIntervalMin;
  maxVersionsPerDoc: MaxAutoVersionsCap;
}

export const DEFAULT_HISTORY_PREFS: HistoryPluginPrefs = {
  autoIntervalMin: 5,
  maxVersionsPerDoc: 50,
};

export const AUTO_INTERVAL_OPTIONS: ReadonlyArray<{
  value: AutoSnapshotIntervalMin;
  label: string;
}> = [
  { value: 1, label: '每 1 分钟' },
  { value: 5, label: '每 5 分钟（推荐）' },
  { value: 10, label: '每 10 分钟' },
  { value: 15, label: '每 15 分钟' },
  { value: 30, label: '每 30 分钟' },
  { value: 0, label: '仅手动保存版本' },
];

export const MAX_AUTO_VERSIONS_OPTIONS: ReadonlyArray<{
  value: MaxAutoVersionsCap;
  label: string;
}> = [
  { value: 20, label: '20 个自动版本' },
  { value: 50, label: '50 个自动版本（推荐）' },
  { value: 100, label: '100 个自动版本' },
  { value: 200, label: '200 个自动版本' },
];

const VALID_INTERVALS = new Set<number>([0, 1, 5, 10, 15, 30]);
const VALID_CAPS = new Set<number>([20, 50, 100, 200]);
const MANUAL_SAVE_COOLDOWN_MS = 60_000;

export function serializeHistoryPrefs(prefs: HistoryPluginPrefs): string {
  return JSON.stringify(prefs);
}

export function deserializeHistoryPrefs(raw: string | undefined): HistoryPluginPrefs {
  if (!raw) return { ...DEFAULT_HISTORY_PREFS };
  try {
    const parsed = JSON.parse(raw) as Partial<Record<keyof HistoryPluginPrefs, unknown>>;
    const rawInterval = Number(parsed.autoIntervalMin);
    const rawCap = Number(parsed.maxVersionsPerDoc);
    return {
      autoIntervalMin: VALID_INTERVALS.has(rawInterval)
        ? (rawInterval as AutoSnapshotIntervalMin)
        : DEFAULT_HISTORY_PREFS.autoIntervalMin,
      maxVersionsPerDoc: VALID_CAPS.has(rawCap)
        ? (rawCap as MaxAutoVersionsCap)
        : DEFAULT_HISTORY_PREFS.maxVersionsPerDoc,
    };
  } catch {
    return { ...DEFAULT_HISTORY_PREFS };
  }
}

export interface AutoSnapshotGateParams {
  source: DocumentSaveSource;
  autoIntervalMin: AutoSnapshotIntervalMin;
  lastSnapshotAtMs: number | null;
  nowMs: number;
  lastContent: string | null;
  nextContent: string;
}

/**
 * Decides whether a document save should trigger a new automatic history snapshot.
 * Prevents 1.2s silent auto-saves from flooding the version timeline.
 */
export function shouldRecordAutoSnapshot(params: AutoSnapshotGateParams): boolean {
  if (!params.nextContent.trim()) return false;
  if (params.lastContent !== null && params.lastContent === params.nextContent) {
    return false;
  }
  if (params.autoIntervalMin === 0) return false;
  if (params.lastSnapshotAtMs === null) return true;

  if (
    params.source === 'leave' ||
    params.source === 'save-as' ||
    params.source === 'force'
  ) {
    return true;
  }

  const elapsed = Math.max(0, params.nowMs - params.lastSnapshotAtMs);
  if (params.source === 'manual') {
    return elapsed >= MANUAL_SAVE_COOLDOWN_MS;
  }

  return elapsed >= params.autoIntervalMin * 60_000;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatVersionTimestamp(createdAtMs: number, nowMs = Date.now()): string {
  const target = new Date(createdAtMs);
  const now = new Date(nowMs);
  const timePart = `${pad2(target.getHours())}:${pad2(target.getMinutes())}`;

  const targetDay = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const nowDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const diffDays = Math.round((nowDay - targetDay) / 86_400_000);

  if (diffDays === 0) return `今天 ${timePart}`;
  if (diffDays === 1) return `昨天 ${timePart}`;

  const datePart = `${pad2(target.getMonth() + 1)}-${pad2(target.getDate())}`;
  if (target.getFullYear() === now.getFullYear()) {
    return `${datePart} ${timePart}`;
  }
  return `${target.getFullYear()}-${datePart} ${timePart}`;
}

export function formatWordDelta(delta: number): string {
  if (delta > 0) return `+${delta}`;
  if (delta < 0) return `${delta}`;
  return '±0';
}

export function formatHistoryBytes(bytes: number): string {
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
