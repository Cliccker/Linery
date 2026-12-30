import { useEffect, useMemo, useRef, useState } from 'react';
import { BookmarkPlus, Check, History, Loader2, Pencil, Trash2, X } from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import { Button, IconButton } from '../../components/ui';
import {
  formatVersionIso,
  formatVersionTimeOnly,
  formatVersionTimestamp,
  formatWordDelta,
  groupVersionsByDay,
} from './historyModel';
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
      tone={composerOpen ? 'active' : 'neutral'}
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

  const groupedVersions = useMemo(() => groupVersionsByDay(versions), [versions]);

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
    <div className="ln-scroll flex-1 min-h-0 overflow-y-auto px-1.5 py-2 flex flex-col gap-1">
      {/* Inline manual snapshot composer */}
      {composerOpen && (
        <div className="mx-0.5 mb-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] p-2 flex flex-col gap-1.5">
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
                if (e.key === 'Escape') {
                  e.stopPropagation();
                }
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
          <div className="flex items-center justify-end gap-1">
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

      {/* Compact single-row pinned current draft item */}
      <button
        type="button"
        aria-current={selectedVersionId === null ? 'true' : undefined}
        onClick={closePreview}
        className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-left transition-colors cursor-pointer ${
          selectedVersionId === null
            ? 'bg-[var(--bg-active)] text-[var(--ink-primary)] font-medium'
            : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]'
        }`}
      >
        <span className="flex items-center gap-2 min-w-0">
          <span
            aria-hidden="true"
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              isDirty ? 'bg-[var(--amber)]' : 'bg-[var(--sage)]'
            }`}
          />
          <span className="text-[12.5px] truncate">当前编辑稿</span>
        </span>
        <span
          className={`text-[11px] shrink-0 ${
            selectedVersionId !== null
              ? 'text-[var(--accent)]'
              : isDirty
              ? 'text-[var(--amber)]'
              : 'text-[var(--ink-secondary)]'
          }`}
        >
          {selectedVersionId !== null ? '返回编辑' : isDirty ? '未保存' : '已保存'}
        </span>
      </button>

      {/* Subtle loading indicator when refreshing */}
      {loading && versions.length === 0 ? (
        <div className="px-2 py-6 flex items-center justify-center gap-1.5 text-[12px] text-[var(--ink-secondary)]">
          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          <span>加载中…</span>
        </div>
      ) : versions.length === 0 ? (
        <div className="px-2 py-6 text-center text-[12px] text-[var(--ink-secondary)] leading-relaxed">
          暂无历史版本，保存或点击右上角书签即可记录。
        </div>
      ) : (
        <div className="flex flex-col gap-2 pt-1 pb-4">
          {groupedVersions.map((group) => (
            <section key={group.key} aria-label={group.label}>
              <div className="px-2 py-1 flex items-center justify-between text-[11px] text-[var(--ink-secondary)]">
                <span>{group.label}</span>
                <span className="tabular-nums">{group.items.length}</span>
              </div>

              <ol className="relative ml-2.5 pl-2.5 border-l border-[var(--border-hairline)] flex flex-col gap-0.5">
                {group.items.map((v) => {
                  const isSelected = selectedVersionId === v.id;
                  const isEditing = editingId === v.id;
                  const shortTime = formatVersionTimeOnly(v.createdAtMs);
                  const fullTime = formatVersionTimestamp(v.createdAtMs);
                  const isoTime = formatVersionIso(v.createdAtMs);
                  const dotClass = isSelected
                    ? 'bg-[var(--accent)] ring-2 ring-[var(--accent-soft)]'
                    : v.source === 'manual' || Boolean(v.label)
                    ? 'bg-[var(--accent)]'
                    : v.source === 'restore_backup'
                    ? 'bg-[var(--amber)]'
                    : 'bg-[var(--border-strong)]';
                  const sourceTag =
                    v.source === 'manual' ? '手动' : v.source === 'restore_backup' ? '备份' : null;

                  return (
                    <li key={v.id} className="relative group">
                      <span
                        aria-hidden="true"
                        className={`absolute -left-[13.5px] top-[12px] w-1.5 h-1.5 rounded-full transition-colors ${dotClass}`}
                      />

                      {isEditing ? (
                        <div className="rounded-md bg-[var(--bg-elevated)] border border-[var(--border-strong)] p-1.5 flex flex-col gap-1">
                          <input
                            autoFocus
                            type="text"
                            aria-label={`编辑版本备注 ${fullTime}`}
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
                                if (e.key === 'Escape') {
                                  e.stopPropagation();
                                }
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
                            className="ln-input w-full px-1.5 py-0.5 text-[12px]"
                          />
                          <div className="flex items-center justify-end gap-0.5">
                            <IconButton
                              aria-label="取消编辑备注"
                              onClick={() => {
                                setEditingId(null);
                                setEditingLabel('');
                              }}
                              className="p-0.5 rounded"
                            >
                              <X className="w-3 h-3" aria-hidden="true" />
                            </IconButton>
                            <IconButton
                              tone="active"
                              aria-label="确认保存备注"
                              onClick={() => void handleEditSubmit(v.id)}
                              className="p-0.5 rounded"
                            >
                              <Check className="w-3 h-3" aria-hidden="true" />
                            </IconButton>
                          </div>
                        </div>
                      ) : (
                        <div
                          className={`flex items-start justify-between gap-1 rounded-md px-2 py-1.5 transition-colors ${
                            isSelected
                              ? 'bg-[var(--accent-soft)] text-[var(--ink-primary)]'
                              : 'hover:bg-[var(--bg-subtle)] text-[var(--ink-primary)]'
                          }`}
                        >
                          <button
                            type="button"
                            aria-current={isSelected ? 'true' : undefined}
                            onClick={() => void selectVersion(v.id)}
                            className="flex-1 min-w-0 overflow-hidden text-left bg-transparent border-0 p-0 cursor-pointer flex flex-col gap-0.5"
                          >
                            {v.label ? (
                              <>
                                <span className="text-[12.5px] font-medium leading-snug text-[var(--ink-primary)] truncate">
                                  {v.label}
                                </span>
                                <span className="flex items-center gap-1.5 text-[11px] text-[var(--ink-secondary)] tabular-nums min-w-0 overflow-hidden">
                                  <time
                                    dateTime={isoTime}
                                    title={fullTime}
                                    className="text-[var(--ink-secondary)] shrink-0"
                                  >
                                    {shortTime}
                                  </time>
                                  <span
                                    className="truncate"
                                    title={`${v.wordCount} 字${
                                      v.wordDelta !== 0 ? ` ${formatWordDelta(v.wordDelta)}` : ''
                                    }`}
                                  >
                                    <span aria-hidden="true" className="mr-1">
                                      ·
                                    </span>
                                    {v.wordCount} 字
                                    {v.wordDelta !== 0 && (
                                      <span
                                        className={`ml-1 ${
                                          v.wordDelta > 0
                                            ? 'text-[var(--sage)]'
                                            : 'text-[var(--danger)]'
                                        }`}
                                      >
                                        {formatWordDelta(v.wordDelta)}
                                      </span>
                                    )}
                                  </span>
                                </span>
                              </>
                            ) : (
                              <span className="flex items-center gap-1.5 text-[12px] leading-snug tabular-nums min-w-0 overflow-hidden">
                                <time
                                  dateTime={isoTime}
                                  title={fullTime}
                                  className={`shrink-0 ${
                                    isSelected
                                      ? 'font-medium text-[var(--ink-primary)]'
                                      : 'text-[var(--ink-secondary)]'
                                  }`}
                                >
                                  {shortTime}
                                </time>
                                <span className="text-[11px] text-[var(--ink-secondary)] truncate">
                                  {v.wordCount} 字
                                  {v.wordDelta !== 0 && (
                                    <span
                                      className={`ml-1 ${
                                        v.wordDelta > 0
                                          ? 'text-[var(--sage)]'
                                          : 'text-[var(--danger)]'
                                      }`}
                                    >
                                      {formatWordDelta(v.wordDelta)}
                                    </span>
                                  )}
                                  {sourceTag && (
                                    <span className="ml-1 text-[var(--accent)]">· {sourceTag}</span>
                                  )}
                                </span>
                              </span>
                            )}
                          </button>

                          <div className="ln-hover-actions flex items-center gap-0.5 shrink-0 pt-0.5">
                            <IconButton
                              title="编辑版本备注"
                              aria-label={`编辑版本备注 ${fullTime}`}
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
                              aria-label={`删除版本 ${fullTime}`}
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
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
