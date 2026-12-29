import { useId } from 'react';
import {
  AUTO_INTERVAL_OPTIONS,
  MAX_AUTO_VERSIONS_OPTIONS,
  type AutoSnapshotIntervalMin,
  type MaxAutoVersionsCap,
} from './historyModel';
import { useHistoryStore } from './useHistoryStore';

export function HistoryPluginSettings() {
  const prefs = useHistoryStore((s) => s.prefs);
  const updatePrefs = useHistoryStore((s) => s.updatePrefs);

  const intervalId = useId();
  const capId = useId();

  return (
    <div className="rounded-xl bg-[var(--bg-sidebar)] border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)]">
      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
        <div className="min-w-0">
          <label
            htmlFor={intervalId}
            className="text-[13px] font-medium text-[var(--ink-primary)] block"
          >
            自动归档间隔
          </label>
          <p className="text-[12px] text-[var(--ink-secondary)] mt-0.5 leading-relaxed">
            编辑并自动保存时按此间隔合并生成历史快照，切换文档时自动记录最新进度。
          </p>
        </div>
        <select
          id={intervalId}
          value={prefs.autoIntervalMin}
          onChange={(e) =>
            updatePrefs({
              autoIntervalMin: Number(e.target.value) as AutoSnapshotIntervalMin,
            })
          }
          className="ln-select px-3 py-1.5 text-[12.5px] shrink-0"
        >
          {AUTO_INTERVAL_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-center justify-between gap-4 px-4 py-3.5">
        <div className="min-w-0">
          <label
            htmlFor={capId}
            className="text-[13px] font-medium text-[var(--ink-primary)] block"
          >
            单篇文档保留上限
          </label>
          <p className="text-[12px] text-[var(--ink-secondary)] mt-0.5 leading-relaxed">
            超出上限时自动清理最早的无备注快照，手动保存与添加备注的版本始终保留。
          </p>
        </div>
        <select
          id={capId}
          value={prefs.maxVersionsPerDoc}
          onChange={(e) =>
            updatePrefs({
              maxVersionsPerDoc: Number(e.target.value) as MaxAutoVersionsCap,
            })
          }
          className="ln-select px-3 py-1.5 text-[12.5px] shrink-0"
        >
          {MAX_AUTO_VERSIONS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
