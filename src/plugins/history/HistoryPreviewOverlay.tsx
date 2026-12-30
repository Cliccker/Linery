import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  Copy,
  FileClock,
  FileDiff,
  FilePlus2,
  FileText,
  ListFilter,
  Loader2,
  MoreHorizontal,
  RotateCcw,
  X,
} from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import { Button, IconButton, SegmentedControl, type SegmentedOption } from '../../components/ui';
import type { EditorCenterOverlayProps } from '../types';
import { computeManuscriptDiff, foldDiffBlocks } from './historyDiff';
import {
  formatVersionIso,
  formatVersionTimestamp,
  normalizeLineEndings,
} from './historyModel';
import { useHistoryStore } from './useHistoryStore';

type CombinedPreviewMode = 'diff-current' | 'diff-previous' | 'raw';

const PREVIEW_MODE_OPTIONS: SegmentedOption<CombinedPreviewMode>[] = [
  {
    id: 'diff-current',
    label: <FileDiff className="w-3.5 h-3.5" aria-hidden="true" />,
    title: '对比当前稿',
    ariaLabel: '对比当前稿',
  },
  {
    id: 'diff-previous',
    label: <FileClock className="w-3.5 h-3.5" aria-hidden="true" />,
    title: '对比上一版',
    ariaLabel: '对比上一版',
  },
  {
    id: 'raw',
    label: <FileText className="w-3.5 h-3.5" aria-hidden="true" />,
    title: '查看该版全文',
    ariaLabel: '查看该版全文',
  },
];

export function HistoryPreviewOverlay({
  onRestoreContent,
  onCreateDocumentWithContent,
}: EditorCenterOverlayProps) {
  const currentFilePath = useAppStore((s) => s.currentFilePath);
  const currentFileName = useAppStore((s) => s.currentFileName);
  const currentMarkdown = useAppStore((s) => s.markdown);
  const settingsModalOpen = useAppStore((s) => s.settingsModalOpen);
  const showToast = useAppStore((s) => s.showToast);

  const selectedVersionId = useHistoryStore((s) => s.selectedVersionId);
  const selectedDetail = useHistoryStore((s) => s.selectedDetail);
  const detailLoading = useHistoryStore((s) => s.detailLoading);
  const viewMode = useHistoryStore((s) => s.viewMode);
  const compareTarget = useHistoryStore((s) => s.compareTarget);
  const onlyChanges = useHistoryStore((s) => s.onlyChanges);

  const setViewMode = useHistoryStore((s) => s.setViewMode);
  const setCompareTarget = useHistoryStore((s) => s.setCompareTarget);
  const setOnlyChanges = useHistoryStore((s) => s.setOnlyChanges);
  const closePreview = useHistoryStore((s) => s.closePreview);
  const prepareRestoreBackup = useHistoryStore((s) => s.prepareRestoreBackup);
  const refreshVersions = useHistoryStore((s) => s.refreshVersions);

  const [restoring, setRestoring] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuContainerRef = useRef<HTMLDivElement | null>(null);
  const moreTriggerRef = useRef<HTMLButtonElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  const combinedMode: CombinedPreviewMode =
    viewMode === 'raw'
      ? 'raw'
      : compareTarget === 'previous'
      ? 'diff-previous'
      : 'diff-current';

  const handleCombinedModeChange = (next: CombinedPreviewMode) => {
    if (next === 'raw') {
      setViewMode('raw');
    } else if (next === 'diff-previous') {
      setViewMode('diff');
      setCompareTarget('previous');
    } else {
      setViewMode('diff');
      setCompareTarget('current');
    }
  };

  const closeMoreMenuAndRefocus = useCallback(() => {
    setMoreMenuOpen(false);
    moreTriggerRef.current?.focus();
  }, []);

  useEffect(() => {
    setMoreMenuOpen(false);
  }, [selectedVersionId]);

  useEffect(() => {
    if (settingsModalOpen && moreMenuOpen) {
      setMoreMenuOpen(false);
    }
  }, [settingsModalOpen, moreMenuOpen]);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        moreMenuContainerRef.current &&
        !moreMenuContainerRef.current.contains(e.target as Node)
      ) {
        setMoreMenuOpen(false);
      }
    };
    const onFocusIn = (e: FocusEvent) => {
      if (
        moreMenuContainerRef.current &&
        !moreMenuContainerRef.current.contains(e.target as Node)
      ) {
        setMoreMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (e.isComposing || e.keyCode === 229) return;
      if (useAppStore.getState().settingsModalOpen || document.querySelector('dialog[open]')) {
        setMoreMenuOpen(false);
        return;
      }
      e.preventDefault();
      closeMoreMenuAndRefocus();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('focusin', onFocusIn, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('focusin', onFocusIn, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [moreMenuOpen, closeMoreMenuAndRefocus]);

  const handleMoreTriggerKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setMoreMenuOpen(true);
      window.requestAnimationFrame(() => {
        const first = moreMenuRef.current?.querySelector<HTMLButtonElement>(
          'button[role="menuitem"]:not([disabled])'
        );
        first?.focus();
      });
    } else if (e.key === 'Tab' && moreMenuOpen) {
      setMoreMenuOpen(false);
    }
  };

  const handleMoreMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const menu = moreMenuRef.current;
    if (!menu) return;
    const items = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not([disabled])')
    );
    const currentIdx = items.indexOf(document.activeElement as HTMLButtonElement);

    switch (e.key) {
      case 'ArrowDown':
        if (items.length > 0) {
          e.preventDefault();
          items[(currentIdx + 1) % items.length]?.focus();
        }
        break;
      case 'ArrowUp':
        if (items.length > 0) {
          e.preventDefault();
          items[currentIdx <= 0 ? items.length - 1 : currentIdx - 1]?.focus();
        }
        break;
      case 'Home':
        if (items.length > 0) {
          e.preventDefault();
          items[0]?.focus();
        }
        break;
      case 'End':
        if (items.length > 0) {
          e.preventDefault();
          items[items.length - 1]?.focus();
        }
        break;
      case 'Tab':
        setMoreMenuOpen(false);
        break;
      default:
        break;
    }
  };

  const hasPrevious = Boolean(selectedDetail?.prevVersionId);

  const diffResult = useMemo(() => {
    if (!selectedDetail || viewMode !== 'diff') return null;
    if (compareTarget === 'current') {
      return computeManuscriptDiff(selectedDetail.content, currentMarkdown);
    }
    if (!hasPrevious) {
      return null;
    }
    return computeManuscriptDiff(selectedDetail.prevContent ?? '', selectedDetail.content);
  }, [selectedDetail, viewMode, compareTarget, currentMarkdown, hasPrevious]);

  const hasActiveDiff = Boolean(viewMode === 'diff' && diffResult && !diffResult.identical);

  const displayItems = useMemo(() => {
    if (!diffResult) return [];
    return foldDiffBlocks(diffResult.blocks, onlyChanges, 1);
  }, [diffResult, onlyChanges]);

  const isSameAsCurrent = Boolean(
    selectedDetail &&
      normalizeLineEndings(selectedDetail.content) === normalizeLineEndings(currentMarkdown)
  );

  const handleCopy = async () => {
    setMoreMenuOpen(false);
    if (!selectedDetail) return;
    try {
      await navigator.clipboard.writeText(selectedDetail.content);
      showToast('已复制该版本全文', 'success');
    } catch {
      showToast('复制失败，请手动选中正文复制', 'error');
    }
  };

  const handleExtractDraft = () => {
    setMoreMenuOpen(false);
    if (!selectedDetail) return;
    const stem = currentFileName.replace(/\.[^.]+$/, '').trim() || '文档';
    const content = selectedDetail.content;
    closePreview();
    onCreateDocumentWithContent(`${stem}-历史版本`, content);
  };

  const handleRestore = async () => {
    if (!selectedDetail || restoring || isSameAsCurrent) return;
    setRestoring(true);
    try {
      const backedUp = await prepareRestoreBackup(selectedDetail.content);
      const ok = await onRestoreContent(selectedDetail.content);
      if (ok) {
        closePreview();
        await refreshVersions(currentFilePath);
        showToast(
          backedUp ? '已恢复到所选版本，原内容已自动备份' : '已恢复到所选版本',
          'success'
        );
      }
    } finally {
      setRestoring(false);
    }
  };

  const statusText = useMemo(() => {
    if (!selectedDetail || viewMode === 'raw') return null;
    if (compareTarget === 'previous' && !hasPrevious) {
      return '最早版本';
    }
    if (diffResult?.identical) {
      return compareTarget === 'current' ? '与当前稿一致' : '与上一版一致';
    }
    return null;
  }, [selectedDetail, viewMode, compareTarget, hasPrevious, diffResult]);

  return (
    <section
      role="region"
      aria-label="历史版本预览"
      className="absolute inset-0 z-20 flex flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
    >
      {/* Unified Single-Row Paper-Blended Preview Bar */}
      <header className="min-h-[42px] shrink-0 px-4 py-1.5 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)] flex flex-wrap items-center justify-between gap-2 select-none">
        {/* Left: Version identity + quiet inline status/diff summary */}
        <div className="min-w-0 flex items-center gap-2 flex-wrap">
          {selectedDetail ? (
            <>
              <time
                dateTime={formatVersionIso(selectedDetail.createdAtMs)}
                className="text-[12.5px] font-medium text-[var(--ink-primary)] tabular-nums shrink-0"
              >
                {formatVersionTimestamp(selectedDetail.createdAtMs)}
              </time>

              {selectedDetail.label && (
                <span
                  title={selectedDetail.label}
                  className="max-w-[140px] truncate text-[12px] font-medium text-[var(--accent)]"
                >
                  {selectedDetail.label}
                </span>
              )}

              <span className="text-[12px] text-[var(--ink-secondary)] tabular-nums flex items-center gap-1.5">
                <span>{selectedDetail.wordCount} 字</span>

                {statusText && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{statusText}</span>
                  </>
                )}

                {hasActiveDiff && diffResult && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      className="text-[var(--sage)]"
                      title={compareTarget === 'current' ? '当前新增' : '此版本新增'}
                    >
                      +{diffResult.addedCount} 增
                    </span>
                    <span
                      className="text-[var(--danger)]"
                      title={
                        compareTarget === 'current' ? '该版原有（当前已删）' : '较上一版删除'
                      }
                    >
                      -{diffResult.removedCount} 删
                    </span>
                  </>
                )}
              </span>
            </>
          ) : (
            <span className="text-[12.5px] text-[var(--ink-secondary)]">正在加载历史版本…</span>
          )}
        </div>

        {/* Right: Single-group view switch + hierarchical actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          <SegmentedControl
            value={combinedMode}
            onChange={handleCombinedModeChange}
            options={PREVIEW_MODE_OPTIONS}
            ariaLabel="历史预览模式"
            itemClassName="px-2 py-1"
          />

          <IconButton
            disabled={!hasActiveDiff}
            tone={hasActiveDiff && onlyChanges ? 'active' : 'neutral'}
            aria-pressed={hasActiveDiff ? onlyChanges : false}
            title={
              !hasActiveDiff
                ? '当前视图无可筛选的改动段落'
                : onlyChanges
                ? '显示全文上下文'
                : '仅看改动段落'
            }
            aria-label="仅看改动段落"
            onClick={() => setOnlyChanges(!onlyChanges)}
            className="w-7 h-7"
          >
            <ListFilter className="w-3.5 h-3.5" aria-hidden="true" />
          </IconButton>

          <span
            role="separator"
            aria-orientation="vertical"
            className="h-3.5 border-l border-[var(--border-hairline)] mx-0.5"
          />

          <Button
            variant={isSameAsCurrent ? 'ghost' : 'primary'}
            size="xs"
            loading={restoring}
            disabled={!selectedDetail || isSameAsCurrent}
            title={isSameAsCurrent ? '与当前编辑稿内容一致' : '恢复前将自动备份当前编辑稿'}
            icon={<RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
            onClick={() => void handleRestore()}
          >
            恢复此版本
          </Button>

          {/* Overflow menu for secondary actions */}
          <div ref={moreMenuContainerRef} className="relative">
            <IconButton
              ref={moreTriggerRef}
              tone={moreMenuOpen ? 'active' : 'neutral'}
              disabled={!selectedDetail || restoring}
              aria-haspopup="menu"
              aria-expanded={moreMenuOpen}
              aria-label="更多版本操作"
              title="更多操作"
              onClick={(e) => {
                const next = !moreMenuOpen;
                setMoreMenuOpen(next);
                if (next && e.detail === 0) {
                  window.requestAnimationFrame(() => {
                    const first = moreMenuRef.current?.querySelector<HTMLButtonElement>(
                      'button[role="menuitem"]:not([disabled])'
                    );
                    first?.focus();
                  });
                }
              }}
              onKeyDown={handleMoreTriggerKeyDown}
              className="w-7 h-7"
            >
              <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
            </IconButton>

            {moreMenuOpen && (
              <div
                ref={moreMenuRef}
                role="menu"
                aria-label="更多版本操作"
                tabIndex={-1}
                onKeyDown={handleMoreMenuKeyDown}
                className="ln-menu absolute right-0 top-full mt-1.5 z-40 w-[168px] p-1"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExtractDraft}
                  className="ln-menu-item"
                >
                  <span className="flex items-center gap-2">
                    <FilePlus2
                      className="w-3.5 h-3.5 text-[var(--ink-muted)]"
                      aria-hidden="true"
                    />
                    <span>提取为新草稿</span>
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleCopy()}
                  className="ln-menu-item"
                >
                  <span className="flex items-center gap-2">
                    <Copy
                      className="w-3.5 h-3.5 text-[var(--ink-muted)]"
                      aria-hidden="true"
                    />
                    <span>复制全文</span>
                  </span>
                </button>
              </div>
            )}
          </div>

          <IconButton
            onClick={closePreview}
            title="退出预览 (Esc)"
            aria-label="退出预览"
            className="w-7 h-7"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </IconButton>
        </div>
      </header>

      {/* Pure Paper & Ink Reading Canvas (zero notice banners, aligned with live editor) */}
      <div className="ln-scroll flex-1 min-h-0 overflow-y-auto">
        <div
          className="mx-auto w-full px-8 pt-12 pb-[35vh] text-[16.5px] text-[var(--ink-primary)]"
          style={{
            maxWidth: 'calc(var(--editor-page-width) + 64px)',
            fontFamily: 'var(--font-editor)',
            lineHeight: 'var(--editor-line-height)',
          }}
        >
          {detailLoading || !selectedDetail ? (
            <div className="py-16 flex items-center justify-center gap-2 text-[13px] text-[var(--ink-secondary)] font-sans">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              <span>正在加载版本内容…</span>
            </div>
          ) : viewMode === 'raw' || (compareTarget === 'previous' && !hasPrevious) || diffResult?.identical ? (
            !selectedDetail.content ? (
              <p className="py-12 text-center text-[13px] text-[var(--ink-secondary)] font-sans">
                该版本内容为空。
              </p>
            ) : (
              <div className="whitespace-pre-wrap break-words select-text">
                {selectedDetail.content}
              </div>
            )
          ) : (
            <div className="flex flex-col gap-3 whitespace-pre-wrap break-words select-text">
              {displayItems.map((item) => {
                if (item.kind === 'collapsed') {
                  return (
                    <div
                      key={item.key}
                      className="flex items-center gap-3 py-1 text-[11.5px] text-[var(--ink-secondary)] font-sans select-none tabular-nums"
                    >
                      <span
                        aria-hidden="true"
                        className="flex-1 border-t border-[var(--border-hairline)]"
                      />
                      <span>已折叠 {item.hiddenLineCount} 行未改动内容</span>
                      <span
                        aria-hidden="true"
                        className="flex-1 border-t border-[var(--border-hairline)]"
                      />
                    </div>
                  );
                }

                if (item.kind === 'equal') {
                  return (
                    <div key={item.key} className="text-[var(--ink-primary)]/90">
                      {item.text}
                    </div>
                  );
                }

                return (
                  <div
                    key={item.key}
                    className="-ml-3.5 pl-3 border-l-2 border-[var(--accent)]/35"
                  >
                    {item.spans.map((span, idx) => {
                      if (span.kind === 'insert') {
                        return (
                          <ins key={idx} className="ln-diff-ins">
                            {span.text}
                          </ins>
                        );
                      }
                      if (span.kind === 'delete') {
                        return (
                          <del key={idx} className="ln-diff-del">
                            {span.text}
                          </del>
                        );
                      }
                      return <span key={idx}>{span.text}</span>;
                    })}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
