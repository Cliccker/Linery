import { useEffect, useMemo, useRef, useState } from 'react';
import { BookmarkPlus, Check, History, Loader2, Pencil, Trash2, X } from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import { computeWordStats } from '../../lib/markdown';
import { Button, IconButton } from '../../components/ui';
import { formatVersionTimestamp, formatWordDelta } from './historyModel';
import { useHistoryStore } from './useHistoryStore';

interface HistorySidebarSlotProps {
  onSaveDocument: () => Promise<boolean>;
}

export function HistoryHeaderActions({ onSaveDocument: _onSaveDocument }: HistorySidebarSlotProps) {
  const currentFilePath = useAppStore((s) => s.currentFilePath);
  const composerOpen = useHistoryStore((s) => s.composerOpen);
  const setComposerOpen = useHistoryStore((s) => s.setComposerOpen);

  return (
    <IconButton
      tactile
      disabled={!currentFilePath}
      aria-pressed={composerOpen}
      title={currentFilePath ? '保存当前版本 (Ctrl+Alt+S)' : '请先保存文档到本地'}
      aria-label="保存当前版本"
      onClick={() => setComposerOpen(!composerOpen)}
      className="w-6 h-6 rounded-md"
    >
      <BookmarkPlus className="w-3.5 h-3.5" aria-hidden="true" />
    </IconButton>
  );
}

export function HistoryTimelinePanel({ onSaveDocument }: HistorySidebarSlotProps) {
  const currentFilePath = useAppStore((s) => s.currentFilePath);
  const currentFileName = useAppStore((s) => s.currentFileName);
  const markdown = useAppStore((s) => s.markdown);
  const isDirty = useAppStore((s) => s.isDirty);
  const lastKnownModifiedMs = useAppStore((s) => s.lastKnownModifiedMs);

  const trackedFilePath = useHistoryStore((s) => s.trackedFilePath);
  const versions = useHistoryStore((s) => s.versions);
  const loading = useHistoryStore((s) => s.loading);
  const savingManual = useHistoryStore((s) => s.savingManual);
  const composerOpen = useHistoryStore((s) => s.composerOpen);
  const selectedVersionId = useHistoryStore((s) => s.selectedVersionId);

  const syncForLoadedDocument = useHistoryStore((s) => s.syncForLoadedDocument);
  const setComposerOpen = useHistoryStore((s) => s.setComposerOpen);
  const createManualVersion = useHistoryStore((s) => s.createManualVersion);
  const selectVersion = useHistoryStore((s) => s.selectVersion);
  const closePreview = useHistoryStore((s) => s.closePreview);
  const updateVersionLabel = useHistoryStore((s) => s.updateVersionLabel);
  const deleteVersion = useHistoryStore((s) => s.deleteVersion);

  const [newLabel, setNewLabel] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');
  const composerInputRef = useRef<HTMLInputElement | null>(null);
  const composerComposingRef = useRef(false);
  const editComposingRef = useRef(false);

  const liveWordCount = useMemo(() => computeWordStats(markdown).totalWords, [markdown]);

  useEffect(() => {
    if (trackedFilePath !== currentFilePath) {
      void syncForLoadedDocument({
        path: currentFilePath,
        name: currentFileName,
        content: markdown,
        modifiedMs: lastKnownModifiedMs,
        isDirty,
      });
    }
  }, [
    currentFilePath,
    currentFileName,
    isDirty,
    lastKnownModifiedMs,
    markdown,
    syncForLoadedDocument,
    trackedFilePath,
  ]);

  useEffect(() => {
    if (!composerOpen) {
      setNewLabel('');
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      composerInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [composerOpen]);

  const handleCreateSubmit = async () => {
    if (savingManual) return;
    await createManualVersion(newLabel);
  };

  const handleEditSubmit = async (id: string) => {
    const ok = await updateVersionLabel(id, editingLabel);
    if (ok) {
      setEditingId(null);
      setEditingLabel('');
    }
  };

  if (!currentFilePath) {
    return (
      <div className="ln-scroll flex-1 overflow-y-auto px-3 py-8 flex flex-col items-center text-center gap-3">
        <History className="w-7 h-7 text-[var(--ink-muted)] stroke-[1.5]" aria-hidden="true" />
        <p className="text-[12.5px] text-[var(--ink-secondary)] leading-relaxed">
          保存文档到本地后，将自动记录版本历史。
        </p>
        <Button variant="primary" size="sm" onClick={() => void onSaveDocument()}>
          保存文档
        </Button>
      </div>
    );
  }

  return (
    <div className="ln-scroll flex-1 min-h-0 overflow-y-auto px-2 py-2 flex flex-col gap-2">
      {/* Inline manual snapshot composer */}
      {composerOpen && (
        <div className="rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] p-2 flex flex-col gap-2">
          <input
            ref={composerInputRef}
            type="text"
            aria-label="版本备注"
            placeholder="版本备注（可选，如 初稿）"
            value={newLabel}
            maxLength={120}
            onChange={(e) => setNewLabel(e.target.value)}
            onCompositionStart={() => {
              composerComposingRef.current = true;
            }}
            onCompositionEnd={() => {
              composerComposingRef.current = false;
            }}
            onKeyDown={(e) => {
              if (composerComposingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) {
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setComposerOpen(false);
              } else if (e.key === 'Enter') {
                e.preventDefault();
                void handleCreateSubmit();
              }
            }}
            className="ln-input w-full px-2 py-1 text-[12px]"
          />
          <div className="flex items-center justify-end gap-1.5">
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setComposerOpen(false)}
              disabled={savingManual}
            >
              取消
            </Button>
            <Button
              variant="primary"
              size="xs"
              loading={savingManual}
              onClick={() => void handleCreateSubmit()}
            >
              保存版本
            </Button>
          </div>
        </div>
      )}

      {/* Pinned current live document node */}
      <button
        type="button"
        aria-current={selectedVersionId === null ? 'true' : undefined}
        onClick={closePreview}
        className={`w-full text-left rounded-lg px-2.5 py-2 border transition-colors cursor-pointer ${
          selectedVersionId === null
            ? 'bg-[var(--bg-active)] border-[var(--border-strong)] text-[var(--ink-primary)]'
            : 'bg-[var(--bg-elevated)]/60 border-[var(--border-hairline)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12.5px] font-medium truncate">当前编辑稿</span>
          <span
            className={`text-[11px] shrink-0 ${
              isDirty ? 'text-[var(--amber)]' : 'text-[var(--sage)]'
            }`}
          >
            {isDirty ? '未保存' : '已保存'}
          </span>
        </div>
        <div className="mt-1 text-[11.5px] text-[var(--ink-secondary)] tabular-nums">
          {liveWordCount} 字
        </div>
      </button>

      {/* History count header */}
      <div className="px-1 pt-1 flex items-center justify-between text-[11.5px] text-[var(--ink-secondary)]">
        <span className="tabular-nums">{versions.length} 个历史版本</span>
        {loading && (
          <Loader2 className="w-3 h-3 animate-spin text-[var(--ink-secondary)]" aria-hidden="true" />
        )}
      </div>

      {/* Timeline list */}
      {versions.length === 0 && !loading ? (
        <div className="px-2 py-6 text-center text-[12px] text-[var(--ink-secondary)] leading-relaxed">
          暂无历史版本，编辑保存或点击右上角按钮即可记录。
        </div>
      ) : (
        <ol className="relative ml-2 pl-3 border-l border-[var(--border-hairline)] flex flex-col gap-1.5 pb-4">
          {versions.map((v) => {
            const isSelected = selectedVersionId === v.id;
            const isEditing = editingId === v.id;
            const timeLabel = formatVersionTimestamp(v.createdAtMs);
            const dotClass =
              v.source === 'manual' || Boolean(v.label)
                ? 'bg-[var(--accent)]'
                : v.source === 'restore_backup'
                ? 'bg-[var(--amber)]'
                : 'bg-[var(--border-strong)]';

            return (
              <li key={v.id} className="relative group">
                <span
                  aria-hidden="true"
                  className={`absolute -left-[16.5px] top-3 w-2 h-2 rounded-full ring-2 ring-[var(--bg-sidebar)] ${dotClass}`}
                />

                {isEditing ? (
                  <div className="rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] p-2 flex flex-col gap-1.5">
                    <input
                      autoFocus
                      type="text"
                      aria-label={`编辑版本备注 ${timeLabel}`}
                      placeholder="输入备注（留空可清除）"
                      value={editingLabel}
                      maxLength={120}
                      onChange={(e) => setEditingLabel(e.target.value)}
                      onCompositionStart={() => {
                        editComposingRef.current = true;
                      }}
                      onCompositionEnd={() => {
                        editComposingRef.current = false;
                      }}
                      onKeyDown={(e) => {
                        if (
                          editComposingRef.current ||
                          e.nativeEvent.isComposing ||
                          e.keyCode === 229
                        ) {
                          return;
                        }
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          setEditingId(null);
                          setEditingLabel('');
                        } else if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleEditSubmit(v.id);
                        }
                      }}
                      className="ln-input w-full px-2 py-1 text-[12px]"
                    />
                    <div className="flex items-center justify-end gap-1">
                      <IconButton
                        aria-label="取消编辑备注"
                        onClick={() => {
                          setEditingId(null);
                          setEditingLabel('');
                        }}
                        className="p-1 rounded"
                      >
                        <X className="w-3 h-3" aria-hidden="true" />
                      </IconButton>
                      <IconButton
                        tone="active"
                        aria-label="确认保存备注"
                        onClick={() => void handleEditSubmit(v.id)}
                        className="p-1 rounded"
                      >
                        <Check className="w-3 h-3" aria-hidden="true" />
                      </IconButton>
                    </div>
                  </div>
                ) : (
                  <div
                    className={`rounded-lg border px-2.5 py-2 transition-colors ${
                      isSelected
                        ? 'bg-[var(--accent-soft)] border-[var(--accent)]'
                        : 'bg-[var(--bg-elevated)]/45 border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <button
                      type="button"
                      aria-current={isSelected ? 'true' : undefined}
                      onClick={() => void selectVersion(v.id)}
                      className="w-full text-left bg-transparent border-0 p-0 cursor-pointer flex flex-col gap-1"
                    >
                      <div className="flex items-center justify-between gap-1.5 min-w-0">
                        <time
                          dateTime={new Date(v.createdAtMs).toISOString()}
                          className="text-[11.5px] font-medium text-[var(--ink-secondary)] tabular-nums truncate"
                        >
                          {timeLabel}
                        </time>
                        {v.source === 'manual' && (
                          <span className="ln-badge !text-[10px] !py-0 !px-1.5 shrink-0">
                            手动
                          </span>
                        )}
                        {v.source === 'restore_backup' && (
                          <span className="ln-badge !text-[10px] !py-0 !px-1.5 shrink-0">
                            备份
                          </span>
                        )}
                      </div>

                      {v.label && (
                        <div className="text-[12.5px] text-[var(--ink-primary)] font-medium leading-snug break-words">
                          {v.label}
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--ink-secondary)] tabular-nums">
                        <span>{v.wordCount} 字</span>
                        {v.wordDelta !== 0 && (
                          <span
                            className={
                              v.wordDelta > 0 ? 'text-[var(--sage)]' : 'text-[var(--danger)]'
                            }
                          >
                            {formatWordDelta(v.wordDelta)}
                          </span>
                        )}
                      </div>
                    </button>

                    <div className="ln-hover-actions mt-1 pt-1 border-t border-[var(--border-hairline)] flex items-center justify-end gap-0.5">
                      <IconButton
                        title="编辑版本备注"
                        aria-label={`编辑版本备注 ${timeLabel}`}
                        onClick={() => {
                          setEditingId(v.id);
                          setEditingLabel(v.label ?? '');
                        }}
                        className="p-0.5 rounded"
                      >
                        <Pencil className="w-3 h-3" aria-hidden="true" />
                      </IconButton>
                      <IconButton
                        tone="danger"
                        title="删除此版本"
                        aria-label={`删除版本 ${timeLabel}`}
                        onClick={() => void deleteVersion(v.id)}
                        className="p-0.5 rounded"
                      >
                        <Trash2 className="w-3 h-3" aria-hidden="true" />
                      </IconButton>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
