import { useCallback, useEffect, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import {
  ArrowDownToLine,
  Check,
  Copy,
  FileArchive,
  Hash,
  Pencil,
  Plus,
  Quote,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import { api, extractErrorMessage } from '../../lib/tauri';
import type { FlomoMemo } from '../../types';
import { FlomoNoteEditor } from './FlomoNoteEditor';

interface FlomoSidebarProps {
  onInsertMarkdown: (md: string) => void;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripInlineTags(text: string, tags: string[]): string {
  if (!tags.length) return text.trim();
  const sorted = [...tags].sort((a, b) => b.length - a.length);
  let result = text;
  for (const tag of sorted) {
    const clean = tag.replace(/^#/, '').trim();
    if (!clean) continue;
    const re = new RegExp(`#${escapeRegExp(clean)}(?=[\\s\\p{P}]|$)[ \\t]*`, 'gu');
    result = result.replace(re, '');
  }
  return result
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function FlomoSidebar({ onInsertMarkdown }: FlomoSidebarProps) {
  const rightSidebarOpen = useAppStore((s) => s.rightSidebarOpen);
  const focusMode = useAppStore((s) => s.focusMode);
  const memos = useAppStore((s) => s.flomoMemos);
  const tags = useAppStore((s) => s.flomoTags);
  const stats = useAppStore((s) => s.flomoStats);
  const search = useAppStore((s) => s.flomoSearch);
  const selectedTag = useAppStore((s) => s.flomoSelectedTag);
  const syncing = useAppStore((s) => s.flomoSyncing);
  const importing = useAppStore((s) => s.flomoImporting);

  const setFlomoMemos = useAppStore((s) => s.setFlomoMemos);
  const setFlomoTags = useAppStore((s) => s.setFlomoTags);
  const setFlomoStats = useAppStore((s) => s.setFlomoStats);
  const setFlomoSearch = useAppStore((s) => s.setFlomoSearch);
  const setFlomoSelectedTag = useAppStore((s) => s.setFlomoSelectedTag);
  const setFlomoSyncing = useAppStore((s) => s.setFlomoSyncing);
  const setFlomoImporting = useAppStore((s) => s.setFlomoImporting);
  const openFlomoComposer = useAppStore((s) => s.openFlomoComposer);
  const openSettingsModal = useAppStore((s) => s.openSettingsModal);
  const showToast = useAppStore((s) => s.showToast);

  const [editingMemoId, setEditingMemoId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const refreshFlomoData = useCallback(
    async (q = search, tag = selectedTag) => {
      try {
        const [m, t, st] = await Promise.all([
          api.flomoQueryMemos({ query: q, tag, limit: 80, offset: 0 }),
          api.flomoListTags(),
          api.flomoGetStats(),
        ]);
        setFlomoMemos(m);
        setFlomoTags(t);
        setFlomoStats(st);
      } catch {
        // ignore outside tauri runtime
      }
    },
    [search, selectedTag, setFlomoMemos, setFlomoTags, setFlomoStats]
  );

  useEffect(() => {
    if (!rightSidebarOpen) return;
    const timer = window.setTimeout(() => {
      refreshFlomoData(search, selectedTag);
    }, 160);
    return () => window.clearTimeout(timer);
  }, [rightSidebarOpen, search, selectedTag, refreshFlomoData]);

  if (!rightSidebarOpen || focusMode) return null;

  const handleImportZip = async () => {
    const picked = await openDialog({
      title: '选择 flomo 导出的 ZIP 或 HTML 文件',
      multiple: false,
      filters: [{ name: 'flomo 导出文件', extensions: ['zip', 'html', 'htm'] }],
    });
    if (!picked || typeof picked !== 'string') return;

    setFlomoImporting(true);
    try {
      const summary = await api.flomoImportFile(picked);
      showToast(
        `导入完成：共解析 ${summary.totalParsed} 条（新增 ${summary.inserted}，更新 ${summary.updated}，跳过 ${summary.skipped}）`,
        'success'
      );
      await refreshFlomoData(search, selectedTag);
    } catch (err) {
      showToast(`导入失败：${extractErrorMessage(err)}`, 'error');
    } finally {
      setFlomoImporting(false);
    }
  };

  const handleSyncIncremental = async () => {
    setFlomoSyncing(true);
    try {
      const res = await api.flomoSyncIncremental();
      showToast(
        `flomo 同步完成：拉取 ${res.fetched} 条（新增 ${res.inserted}，更新 ${res.updated}）`,
        'success'
      );
      await refreshFlomoData(search, selectedTag);
    } catch (err) {
      const msg = extractErrorMessage(err);
      showToast(msg, 'error');
      if (msg.includes('鉴权') || msg.includes('Token') || msg.includes('401')) {
        openSettingsModal('plugins');
      }
    } finally {
      setFlomoSyncing(false);
    }
  };

  const startEditMemo = (memo: FlomoMemo) => {
    setEditingMemoId(memo.id);
    setEditingText(memo.contentMd || memo.contentPlain);
  };

  const cancelEditMemo = () => {
    setEditingMemoId(null);
    setEditingText('');
  };

  const saveEditMemo = async () => {
    if (!editingMemoId || !editingText.trim() || savingEdit) return;
    setSavingEdit(true);
    try {
      const res = await api.flomoUpdateMemo(editingMemoId, editingText, true);
      if (res.syncedToCloud) {
        showToast('已更新卡片并同步至 flomo 云端', 'success');
      } else {
        showToast(res.note ?? '已更新本地卡片', 'info');
      }
      setEditingMemoId(null);
      setEditingText('');
      await refreshFlomoData(search, selectedTag);
    } catch (err) {
      showToast(`更新失败：${extractErrorMessage(err)}`, 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const insertAsQuote = (memo: FlomoMemo) => {
    const quotedLines = memo.contentMd
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');
    const block = `\n${quotedLines}\n> — flomo · ${memo.createdAt}\n\n`;
    onInsertMarkdown(block);
    showToast('已以引用块插入正文', 'info');
  };

  const insertPlainMd = (memo: FlomoMemo) => {
    onInsertMarkdown(`\n${memo.contentMd}\n\n`);
    showToast('已插入正文光标处', 'info');
  };

  const copyMemo = async (memo: FlomoMemo) => {
    try {
      await navigator.clipboard.writeText(memo.contentMd);
      showToast('已复制到剪贴板', 'info');
    } catch {
      showToast('复制失败', 'error');
    }
  };

  const deleteLocalMemo = async (memo: FlomoMemo) => {
    try {
      await api.flomoDeleteLocalMemo(memo.id);
      showToast('已从本地卡片库移除', 'info');
      await refreshFlomoData(search, selectedTag);
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  return (
    <aside className="w-[336px] shrink-0 h-full flex flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-sidebar)]">
      {/* Header */}
      <div className="px-3 py-2.5 border-b border-[var(--border-hairline)] flex items-center justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-[13px] font-semibold text-[var(--ink-primary)]">
              flomo 灵感卡片
            </span>
            {stats && (
              <span className="text-[11px] tabular-nums text-[var(--ink-muted)]">
                ({stats.totalMemos})
              </span>
            )}
          </div>
          {stats?.lastSyncedAt && (
            <div className="text-[10.5px] text-[var(--ink-muted)] tabular-nums truncate">
              上次同步：{stats.lastSyncedAt}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => openFlomoComposer('')}
            title="新建 flomo 卡片并写入云端"
            aria-label="新建 flomo 卡片"
            className="p-1.5 rounded-md text-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={syncing}
            onClick={handleSyncIncremental}
            title="从 flomo MCP 增量同步"
            aria-label="从 flomo MCP 增量同步"
            className="p-1.5 rounded-md text-[var(--ink-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-subtle)] disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            disabled={importing}
            onClick={handleImportZip}
            title="导入 flomo 导出包 (.zip / .html)"
            aria-label="导入 flomo 导出包"
            className="p-1.5 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50 transition-colors"
          >
            <FileArchive className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => openSettingsModal('plugins')}
            title="前往设置管理 flomo 插件"
            aria-label="flomo 插件设置"
            className="p-1.5 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
          >
            <Settings2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Search Bar */}
      <div className="px-3 py-2 border-b border-[var(--border-hairline)]">
        <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] focus-within:border-[var(--accent)]">
          <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
          <input
            type="search"
            value={search}
            onChange={(e) => setFlomoSearch(e.target.value)}
            placeholder="检索卡片内容或标签…"
            className="flex-1 min-w-0 bg-transparent text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setFlomoSearch('')}
              aria-label="清空搜索"
              className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        {/* Tag Pills */}
        {tags.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1 max-h-[62px] overflow-y-auto fh-scroll">
            {selectedTag && (
              <button
                type="button"
                onClick={() => setFlomoSelectedTag(null)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-[var(--accent)] text-white"
              >
                <span>#{selectedTag}</span>
                <X className="w-2.5 h-2.5" />
              </button>
            )}
            {tags
              .filter((t) => t.tag !== selectedTag)
              .slice(0, 18)
              .map((t) => (
                <button
                  key={t.tag}
                  type="button"
                  onClick={() => setFlomoSelectedTag(t.tag)}
                  className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-active)] transition-colors"
                >
                  <Hash className="w-2.5 h-2.5 text-[var(--ink-muted)]" />
                  <span>{t.tag}</span>
                  <span className="text-[10px] text-[var(--ink-muted)] tabular-nums ml-0.5">
                    {t.count}
                  </span>
                </button>
              ))}
          </div>
        )}
      </div>

      {/* Memo Stream */}
      <div className="fh-scroll flex-1 overflow-y-auto px-3 py-2.5 flex flex-col gap-2.5">
        {memos.length > 0 ? (
          memos.map((memo) => {
            const isEditing = editingMemoId === memo.id;
            return (
              <article
                key={memo.id}
                className={`group rounded-lg p-3 bg-[var(--bg-elevated)] border transition-colors ${
                  isEditing
                    ? 'border-[var(--accent)]'
                    : 'border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <time className="text-[11px] text-[var(--ink-muted)] tabular-nums">
                    {memo.createdAt}
                  </time>

                  {isEditing ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={savingEdit}
                        onClick={cancelEditMemo}
                        className="px-2 py-0.5 rounded text-[11px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={savingEdit || !editingText.trim()}
                        onClick={saveEditMemo}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-white"
                      >
                        <Check className="w-3 h-3" />
                        <span>{savingEdit ? '保存中…' : '保存'}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={() => startEditMemo(memo)}
                        title="编辑此条卡片（支持 #标签 自动渲染）"
                        className="p-1 rounded hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:text-[var(--accent)]"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => insertAsQuote(memo)}
                        title="以引用块插入正文"
                        className="p-1 rounded hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:text-[var(--accent)]"
                      >
                        <Quote className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => insertPlainMd(memo)}
                        title="直接插入正文"
                        className="p-1 rounded hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                      >
                        <ArrowDownToLine className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => copyMemo(memo)}
                        title="复制 Markdown"
                        className="p-1 rounded hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteLocalMemo(memo)}
                        title="从本地卡片库移除"
                        className="p-1 rounded hover:bg-[var(--bg-subtle)] text-[var(--ink-muted)] hover:text-[var(--danger)]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {isEditing ? (
                  <div className="mt-1">
                    <FlomoNoteEditor
                      value={editingText}
                      onChange={setEditingText}
                      onSubmit={saveEditMemo}
                      onCancel={cancelEditMemo}
                      minRows={3}
                      disabled={savingEdit}
                    />
                    {!memo.flomoSlug && (
                      <p className="mt-1.5 text-[11px] text-[var(--ink-muted)]">
                        提示：该卡片暂无云端 ID，保存将仅更新本地库。
                      </p>
                    )}
                  </div>
                ) : (
                  <>
                    {(() => {
                      const bodyText = stripInlineTags(memo.contentPlain, memo.tags);
                      return bodyText ? (
                        <div
                          onDoubleClick={() => startEditMemo(memo)}
                          title="双击可编辑此卡片"
                          className="text-[13px] leading-[1.68] text-[var(--ink-primary)] whitespace-pre-wrap break-words cursor-text"
                        >
                          {bodyText}
                        </div>
                      ) : null;
                    })()}

                    {memo.attachments.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {memo.attachments.map((att, idx) => {
                          const src = att.localPath
                            ? convertFileSrc(att.localPath)
                            : att.url;
                          if (att.kind === 'image' && src) {
                            return (
                              <img
                                key={idx}
                                src={src}
                                alt={att.name ?? 'flomo 附件'}
                                loading="lazy"
                                className="max-h-28 rounded border border-[var(--border-hairline)] object-cover"
                              />
                            );
                          }
                          return null;
                        })}
                      </div>
                    )}

                    {memo.tags.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {memo.tags.map((tg) => (
                          <button
                            key={tg}
                            type="button"
                            onClick={() => setFlomoSelectedTag(tg)}
                            className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] hover:underline"
                          >
                            #{tg}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </article>
            );
          })
        ) : (
          <div className="py-10 px-4 text-center flex flex-col items-center gap-3">
            <p className="text-[12.5px] text-[var(--ink-secondary)] leading-relaxed">
              {search || selectedTag
                ? '没有找到匹配的 flomo 卡片。'
                : '尚未导入或同步 flomo 卡片。你可以导入导出包，或在「设置 → 插件」配置 MCP 后增量同步与云端写入。'}
            </p>
            {!search && !selectedTag && (
              <div className="flex flex-col gap-1.5 w-full max-w-[200px]">
                <button
                  type="button"
                  disabled={importing}
                  onClick={handleImportZip}
                  className="py-1.5 px-3 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-[12.5px] font-medium transition-colors"
                >
                  {importing ? '正在解析导入…' : '导入 flomo 导出包'}
                </button>
                <button
                  type="button"
                  onClick={() => openSettingsModal('plugins')}
                  className="py-1.5 px-3 rounded-md border border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] text-[var(--ink-primary)] text-[12.5px] transition-colors"
                >
                  配置 flomo MCP
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
