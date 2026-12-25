import { useCallback, useEffect, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import {
  ArrowDownToLine,
  Check,
  Copy,
  FileArchive,
  Hash,
  ImageOff,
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
import { Button, IconButton } from '../../components/ui';
import type { FlomoMemo } from '../../types';
import { FlomoNoteEditor } from './FlomoNoteEditor';

interface FlomoSidebarProps {
  onInsertMarkdown: (md: string) => void;
}

function FlomoAttachmentImage({
  localPath,
  url,
  alt,
}: {
  localPath: string | null;
  url: string | null;
  alt: string;
}) {
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(() =>
    localPath ? null : url
  );
  const [failedKind, setFailedKind] = useState<'missing' | 'remote' | null>(null);

  useEffect(() => {
    let cancelled = false;
    setFailedKind(null);

    if (!localPath) {
      setResolvedSrc(url);
      return;
    }

    setResolvedSrc(null);
    api
      .resolveLocalImages(null, [localPath])
      .then(([res]) => {
        if (cancelled) return;
        if (res?.exists && res.resolvedPath) {
          setResolvedSrc(convertFileSrc(res.resolvedPath));
        } else if (url) {
          setResolvedSrc(url);
        } else {
          setFailedKind('missing');
        }
      })
      .catch(() => {
        if (cancelled) return;
        if (url) {
          setResolvedSrc(url);
        } else {
          setFailedKind('missing');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [localPath, url]);

  if (failedKind) {
    const label = failedKind === 'missing' ? '图片未找到' : '图片加载失败';
    return (
      <div
        role="img"
        aria-label={`${label}：${alt}`}
        title={localPath ?? url ?? alt}
        className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-[var(--radius-md)] border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[11.5px] text-[var(--ink-secondary)]"
      >
        <ImageOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate max-w-[160px]">{label}</span>
      </div>
    );
  }

  if (!resolvedSrc) {
    return null;
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      loading="lazy"
      onError={() => setFailedKind(localPath && !url ? 'missing' : 'remote')}
      className="max-h-28 rounded-[var(--radius-sm)] border border-[var(--border-hairline)] object-cover"
    />
  );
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
        `导入完成：${summary.totalParsed} 条卡片（新增 ${summary.inserted} 条、更新 ${summary.updated} 条、跳过 ${summary.skipped} 条）`,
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
        `同步完成：拉取 ${res.fetched} 条卡片（新增 ${res.inserted} 条、更新 ${res.updated} 条）`,
        'success'
      );
      await refreshFlomoData(search, selectedTag);
    } catch (err) {
      const msg = extractErrorMessage(err);
      showToast(msg, 'error');
      if (msg.includes('授权') || msg.includes('鉴权') || msg.includes('Token') || msg.includes('401')) {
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
        showToast('已更新卡片并同步至云端', 'success');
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
    showToast('已插入引用', 'info');
  };

  const insertPlainMd = (memo: FlomoMemo) => {
    onInsertMarkdown(`\n${memo.contentMd}\n\n`);
    showToast('已插入正文', 'info');
  };

  const copyMemo = async (memo: FlomoMemo) => {
    try {
      await navigator.clipboard.writeText(memo.contentMd);
      showToast('已复制内容', 'info');
    } catch {
      showToast('复制失败：无法访问剪贴板，请检查系统权限', 'error');
    }
  };

  const deleteLocalMemo = async (memo: FlomoMemo) => {
    try {
      await api.flomoDeleteLocalMemo(memo.id);
      showToast('已移除本地卡片', 'info');
      await refreshFlomoData(search, selectedTag);
    } catch (err) {
      showToast(extractErrorMessage(err), 'error');
    }
  };

  return (
    <aside className="w-[336px] shrink-0 h-full flex flex-col border-l border-[var(--border-sidebar)] bg-[var(--bg-sidebar)]">
      {/* Header */}
      <div className="px-3 py-2.5 border-b border-[var(--border-hairline)] flex items-center justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-[13px] font-semibold text-[var(--ink-primary)]">
              flomo 卡片
            </span>
            {stats && (
              <span className="text-[11px] tabular-nums text-[var(--ink-secondary)]">
                {stats.totalMemos} 条
              </span>
            )}
          </div>
          {stats?.lastSyncedAt && (
            <div className="text-[10.5px] text-[var(--ink-secondary)] tabular-nums truncate">
              上次同步：{stats.lastSyncedAt}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1">
          <IconButton
            tactile
            tone="dirty"
            onClick={() => openFlomoComposer('')}
            title="新建 flomo 卡片"
            aria-label="新建 flomo 卡片"
            className="w-7 h-7 rounded-[var(--radius-sm)]"
          >
            <Plus className="w-3.5 h-3.5" />
          </IconButton>
          <IconButton
            disabled={syncing}
            aria-busy={syncing || undefined}
            onClick={handleSyncIncremental}
            title="同步云端卡片"
            aria-label="同步云端卡片"
            className="p-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
          </IconButton>
          <IconButton
            disabled={importing}
            aria-busy={importing || undefined}
            onClick={handleImportZip}
            title="导入导出包 (.zip / .html)"
            aria-label="导入导出包"
            className="p-1.5"
          >
            <FileArchive className="w-3.5 h-3.5" />
          </IconButton>
          <IconButton
            onClick={() => openSettingsModal('plugins')}
            title="打开插件设置"
            aria-label="打开插件设置"
            className="p-1.5"
          >
            <Settings2 className="w-3.5 h-3.5" />
          </IconButton>
        </div>
      </div>

      {/* Search Bar (凹入搜索框) */}
      <div className="px-3 py-2 border-b border-[var(--border-hairline)]">
        <div className="ln-input-wrap flex items-center gap-1.5 px-2.5 py-1.5">
          <Search className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />
          <input
            type="search"
            aria-label="搜索 flomo 卡片"
            value={search}
            onChange={(e) => setFlomoSearch(e.target.value)}
            placeholder="搜索卡片内容或标签…"
            className="flex-1 min-w-0 bg-transparent text-[12.5px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none"
          />
          {search && (
            <IconButton
              onClick={() => setFlomoSearch('')}
              aria-label="清空搜索"
              className="p-0.5"
            >
              <X className="w-3 h-3" />
            </IconButton>
          )}
        </div>

        {/* Tag Pills */}
        {tags.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1 max-h-[62px] overflow-y-auto ln-scroll">
            {selectedTag && (
              <button
                type="button"
                onClick={() => setFlomoSelectedTag(null)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--radius-pill)] text-[11px] bg-[var(--accent)] text-[var(--on-accent)]"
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
                  className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-[var(--radius-pill)] text-[11px] bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-active)] transition-colors"
                >
                  <Hash className="w-2.5 h-2.5 text-[var(--ink-muted)]" />
                  <span>{t.tag}</span>
                  <span className="text-[10px] text-[var(--ink-secondary)] tabular-nums ml-0.5">
                    {t.count}
                  </span>
                </button>
              ))}
          </div>
        )}
      </div>

      {/* Memo Stream */}
      <div className="ln-scroll flex-1 overflow-y-auto px-3 py-2.5 flex flex-col gap-2.5">
        {memos.length > 0 ? (
          memos.map((memo) => {
            const isEditing = editingMemoId === memo.id;
            return (
              <article
                key={memo.id}
                data-selected={isEditing ? 'true' : undefined}
                className="ln-card-interactive group p-3"
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <time className="text-[11px] text-[var(--ink-secondary)] tabular-nums">
                    {memo.createdAt}
                  </time>

                  {isEditing ? (
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={savingEdit}
                        onClick={cancelEditMemo}
                      >
                        取消
                      </Button>
                      <Button
                        variant="primary"
                        size="xs"
                        loading={savingEdit}
                        disabled={!editingText.trim()}
                        icon={<Check className="w-3 h-3" />}
                        onClick={saveEditMemo}
                      >
                        {savingEdit ? '保存中…' : '保存'}
                      </Button>
                    </div>
                  ) : (
                    <div className="ln-hover-actions flex items-center gap-0.5">
                      <IconButton
                        onClick={() => startEditMemo(memo)}
                        title="编辑卡片"
                        aria-label="编辑卡片"
                        className="p-1"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </IconButton>
                      <IconButton
                        onClick={() => insertAsQuote(memo)}
                        title="插入为引用"
                        aria-label="插入为引用"
                        className="p-1"
                      >
                        <Quote className="w-3.5 h-3.5" />
                      </IconButton>
                      <IconButton
                        onClick={() => insertPlainMd(memo)}
                        title="插入正文"
                        aria-label="插入正文"
                        className="p-1"
                      >
                        <ArrowDownToLine className="w-3.5 h-3.5" />
                      </IconButton>
                      <IconButton
                        onClick={() => copyMemo(memo)}
                        title="复制内容"
                        aria-label="复制内容"
                        className="p-1"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </IconButton>
                      <IconButton
                        tone="danger"
                        onClick={() => deleteLocalMemo(memo)}
                        title="移除本地卡片"
                        aria-label="移除本地卡片"
                        className="p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </IconButton>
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
                      <p className="mt-1.5 text-[11px] text-[var(--ink-secondary)]">
                        该卡片未关联云端，保存仅更新本地内容。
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
                          title="双击编辑卡片"
                          className="text-[13px] leading-[1.68] text-[var(--ink-primary)] whitespace-pre-wrap break-words cursor-text"
                        >
                          {bodyText}
                        </div>
                      ) : null;
                    })()}

                    {memo.attachments.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {memo.attachments.map((att, idx) => {
                          if (att.kind === 'image' && (att.localPath || att.url)) {
                            return (
                              <FlomoAttachmentImage
                                key={idx}
                                localPath={att.localPath}
                                url={att.url}
                                alt={att.name ?? 'flomo 附件'}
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
                            className="text-[11px] px-1.5 py-0.5 rounded-[var(--radius-sm)] bg-[var(--accent-soft)] text-[var(--accent)] hover:underline"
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
                ? '未找到匹配的 flomo 卡片。'
                : '暂无 flomo 卡片。可导入导出包，或在「设置 → 插件」配置云端同步。'}
            </p>
            {!search && !selectedTag && (
              <div className="flex flex-col gap-2 w-full max-w-[200px]">
                <Button
                  variant="primary"
                  size="sm"
                  loading={importing}
                  onClick={handleImportZip}
                  className="w-full"
                >
                  {importing ? '导入中…' : '导入导出包'}
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  onClick={() => openSettingsModal('plugins')}
                  className="w-full"
                >
                  配置云端同步
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
