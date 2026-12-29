import { useMemo, useState } from 'react';
import { Copy, FilePlus2, Loader2, RotateCcw, X } from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import { Button, IconButton, SegmentedControl, type SegmentedOption } from '../../components/ui';
import type { EditorCenterOverlayProps } from '../types';
import { computeManuscriptDiff, foldDiffBlocks } from './historyDiff';
import { formatVersionTimestamp } from './historyModel';
import {
  useHistoryStore,
  type HistoryCompareTarget,
  type HistoryViewMode,
} from './useHistoryStore';

const VIEW_MODE_OPTIONS: SegmentedOption<HistoryViewMode>[] = [
  { id: 'diff', label: '差异对比' },
  { id: 'raw', label: '该版全文' },
];

const COMPARE_TARGET_OPTIONS: SegmentedOption<HistoryCompareTarget>[] = [
  { id: 'current', label: '对比当前稿' },
  { id: 'previous', label: '对比上一版' },
];

export function HistoryPreviewOverlay({
  onRestoreContent,
  onCreateDocumentWithContent,
}: EditorCenterOverlayProps) {
  const currentFilePath = useAppStore((s) => s.currentFilePath);
  const currentFileName = useAppStore((s) => s.currentFileName);
  const currentMarkdown = useAppStore((s) => s.markdown);
  const showToast = useAppStore((s) => s.showToast);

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

  const displayItems = useMemo(() => {
    if (!diffResult) return [];
    return foldDiffBlocks(diffResult.blocks, onlyChanges, 1);
  }, [diffResult, onlyChanges]);

  const isSameAsCurrent = Boolean(selectedDetail && selectedDetail.content === currentMarkdown);

  const handleCopy = async () => {
    if (!selectedDetail) return;
    try {
      await navigator.clipboard.writeText(selectedDetail.content);
      showToast('已复制该版本全文', 'success');
    } catch {
      showToast('复制失败，请手动选中正文复制', 'error');
    }
  };

  const handleExtractDraft = () => {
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

  return (
    <section
      role="region"
      aria-label="历史版本预览"
      className="absolute inset-0 z-20 flex flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
    >
      {/* Top Preview Toolbar */}
      <header className="shrink-0 px-4 py-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-sidebar)] flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex items-center gap-2 flex-wrap">
            {selectedDetail ? (
              <>
                <time
                  dateTime={new Date(selectedDetail.createdAtMs).toISOString()}
                  className="text-[13px] font-semibold text-[var(--ink-primary)] tabular-nums"
                >
                  {formatVersionTimestamp(selectedDetail.createdAtMs)}
                </time>
                {selectedDetail.label && (
                  <span className="ln-badge !text-[var(--accent)] !border-[var(--accent)]/30 !bg-[var(--accent-soft)]">
                    {selectedDetail.label}
                  </span>
                )}
                <span className="text-[12px] text-[var(--ink-secondary)] tabular-nums">
                  {selectedDetail.wordCount} 字
                  {viewMode === 'diff' && diffResult && !diffResult.identical && (
                    <>
                      {' · '}
                      <span className="text-[var(--sage)]">新增 {diffResult.addedCount} 处</span>
                      {' · '}
                      <span className="text-[var(--danger)]">删除 {diffResult.removedCount} 处</span>
                    </>
                  )}
                </span>
              </>
            ) : (
              <span className="text-[12.5px] text-[var(--ink-secondary)]">正在加载历史版本…</span>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <SegmentedControl
              value={viewMode}
              onChange={setViewMode}
              options={VIEW_MODE_OPTIONS}
              ariaLabel="历史预览视图"
              itemClassName="px-2.5 py-1 text-[12px] whitespace-nowrap"
            />
            <Button
              variant="default"
              size="xs"
              disabled={!selectedDetail || restoring}
              icon={<FilePlus2 className="w-3.5 h-3.5" aria-hidden="true" />}
              onClick={handleExtractDraft}
            >
              提取为新草稿
            </Button>
            <Button
              variant="default"
              size="xs"
              disabled={!selectedDetail || restoring}
              icon={<Copy className="w-3.5 h-3.5" aria-hidden="true" />}
              onClick={() => void handleCopy()}
            >
              复制全文
            </Button>
            <Button
              variant="primary"
              size="xs"
              loading={restoring}
              disabled={!selectedDetail || isSameAsCurrent}
              title={isSameAsCurrent ? '与当前编辑稿内容一致' : '恢复前将自动备份当前编辑稿'}
              icon={<RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
              onClick={() => void handleRestore()}
            >
              恢复此版本
            </Button>
            <IconButton
              onClick={closePreview}
              title="退出预览 (Esc)"
              aria-label="退出预览"
              className="w-7 h-7"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </IconButton>
          </div>
        </div>

        {/* Sub-bar: diff target & legend */}
        {viewMode === 'diff' && selectedDetail && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-hairline)]">
            <div className="flex items-center gap-2.5 flex-wrap">
              <SegmentedControl
                value={compareTarget}
                onChange={setCompareTarget}
                options={COMPARE_TARGET_OPTIONS}
                ariaLabel="差异对比基准"
                itemClassName="px-2 py-0.5 text-[11.5px] whitespace-nowrap"
              />
              {diffResult && (
                <label className="flex items-center gap-1.5 text-[12px] text-[var(--ink-secondary)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={onlyChanges}
                    onChange={(e) => setOnlyChanges(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>仅看改动段落</span>
                </label>
              )}
            </div>

            {diffResult && (
              <div className="flex items-center gap-2 text-[11.5px] text-[var(--ink-secondary)]">
                <span className="inline-flex items-center gap-1">
                  <del className="ln-diff-del px-1 rounded text-[11px] no-underline">删</del>
                  <span>
                    {compareTarget === 'current' ? '该版原有（当前已删）' : '较上一版删除'}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <ins className="ln-diff-ins px-1 rounded text-[11px] no-underline">增</ins>
                  <span>
                    {compareTarget === 'current' ? '当前新增' : '此版本新增'}
                  </span>
                </span>
              </div>
            )}
          </div>
        )}
      </header>

      {/* Scrollable Paper & Ink Reading Canvas */}
      <div className="ln-scroll flex-1 min-h-0 overflow-y-auto">
        <div
          className="mx-auto w-full px-8 sm:px-10 py-9 pb-28 text-[16px] text-[var(--ink-primary)]"
          style={{
            maxWidth: 'var(--editor-page-width)',
            fontFamily: 'var(--font-editor)',
            lineHeight: 'var(--editor-line-height)',
          }}
        >
          {detailLoading || !selectedDetail ? (
            <div className="py-16 flex items-center justify-center gap-2 text-[13px] text-[var(--ink-secondary)] font-sans">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              <span>正在加载版本内容…</span>
            </div>
          ) : viewMode === 'raw' ? (
            selectedDetail.content ? (
              <div className="whitespace-pre-wrap break-words select-text">
                {selectedDetail.content}
              </div>
            ) : (
              <p className="py-12 text-center text-[13px] text-[var(--ink-secondary)] font-sans">
                该版本内容为空。
              </p>
            )
          ) : compareTarget === 'previous' && !hasPrevious ? (
            <div className="flex flex-col gap-5">
              <div className="ln-notice ln-notice-info font-sans">
                当前已是记录中的最早版本，以下展示该版本全文内容。
              </div>
              <div className="whitespace-pre-wrap break-words select-text">
                {selectedDetail.content}
              </div>
            </div>
          ) : diffResult?.identical ? (
            <div className="flex flex-col gap-5">
              <div className="ln-notice ln-notice-success font-sans">
                {compareTarget === 'current'
                  ? '该版本与当前编辑稿内容一致。'
                  : '该版本与上一版本内容一致。'}
              </div>
              <div className="whitespace-pre-wrap break-words select-text">
                {selectedDetail.content}
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3 whitespace-pre-wrap break-words select-text">
              {displayItems.map((item) => {
                if (item.kind === 'collapsed') {
                  return (
                    <div
                      key={item.key}
                      className="py-1.5 px-3 rounded-md bg-[var(--bg-subtle)] text-[12px] text-[var(--ink-secondary)] text-center font-sans select-none tabular-nums"
                    >
                      已折叠 {item.hiddenLineCount} 行未改动内容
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
                    className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)]/65 px-3 py-1.5"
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
