import { useEffect, useId, useRef, type CSSProperties } from 'react';
import { Check, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import {
  DEFAULT_EDITOR_LINE_HEIGHT,
  DEFAULT_EDITOR_PAGE_WIDTH,
  EDITOR_LINE_HEIGHT_RANGE,
  EDITOR_PAGE_WIDTH_RANGE,
  useAppStore,
} from '../../stores/useAppStore';
import { api } from '../../lib/tauri';

function sliderVars(min: number, max: number, value: number): CSSProperties {
  return {
    '--attr-min': min,
    '--attr-max': max,
    '--control-value': value,
  } as CSSProperties;
}

export function TypographyAdjustOverlay() {
  const adjusting = useAppStore((s) => s.typographyAdjusting);
  const draft = useAppStore((s) => s.typographyDraft);
  const updateTypographyDraft = useAppStore((s) => s.updateTypographyDraft);
  const resetTypographyDraft = useAppStore((s) => s.resetTypographyDraft);
  const commitTypographyAdjust = useAppStore((s) => s.commitTypographyAdjust);
  const cancelTypographyAdjust = useAppStore((s) => s.cancelTypographyAdjust);
  const showToast = useAppStore((s) => s.showToast);

  const lineHeightId = useId();
  const pageWidthId = useId();
  const firstSliderRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!adjusting) return;
    const raf = window.requestAnimationFrame(() => {
      firstSliderRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [adjusting]);

  if (!adjusting || !draft) return null;

  const isDefault =
    Math.abs(draft.lineHeight - DEFAULT_EDITOR_LINE_HEIGHT) < 0.001 &&
    draft.pageWidth === DEFAULT_EDITOR_PAGE_WIDTH;

  const handleSave = () => {
    const committed = commitTypographyAdjust();
    if (!committed) return;
    api.setSetting('pref.editorLineHeight', String(committed.lineHeight)).catch(() => {});
    api.setSetting('pref.editorPageWidth', String(committed.pageWidth)).catch(() => {});
    showToast(
      `已保存排版设置：行距 ${committed.lineHeight.toFixed(2)} · 页宽 ${committed.pageWidth}px`,
      'success'
    );
  };

  return (
    <>
      {/* Subtle page-width column guide lines aligned with editor text column */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-10 flex justify-center px-8 overflow-hidden"
      >
        <div
          className="h-full w-full border-x border-dashed border-[var(--accent)]/25 transition-[max-width] duration-75"
          style={{ maxWidth: 'var(--editor-page-width)' }}
        />
      </div>

      {/* Compact floating control bar anchored at bottom of document */}
      <section
        role="region"
        aria-label="实时调节行距与页宽"
        className="absolute bottom-5 left-1/2 -translate-x-1/2 z-30 w-[min(460px,calc(100%-32px))] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] shadow-[var(--shadow-popover)] px-4 py-3.5 select-none"
      >
        <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-2 min-w-0">
            <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
            <span className="text-[13px] font-semibold text-[var(--ink-primary)]">
              实时排版调节
            </span>
            <span className="text-[11.5px] text-[var(--ink-muted)] truncate">
              拖动滑块直接在当前文档预览
            </span>
          </div>
          <button
            type="button"
            onClick={cancelTypographyAdjust}
            aria-label="取消并关闭排版调节"
            title="取消 (Esc)"
            className="p-1 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex flex-col gap-2.5 py-3">
          {/* Line Height Slider */}
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center justify-between text-[12.5px]">
              <label htmlFor={lineHeightId} className="text-[var(--ink-primary)] font-medium">
                行距
              </label>
              <div className="flex items-center gap-1.5 tabular-nums">
                {Math.abs(draft.lineHeight - DEFAULT_EDITOR_LINE_HEIGHT) < 0.001 && (
                  <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--ink-muted)]">
                    默认
                  </span>
                )}
                <span className="text-[var(--ink-primary)] font-medium min-w-[3.2em] text-right">
                  {draft.lineHeight.toFixed(2)}
                </span>
              </div>
            </div>
            <input
              ref={firstSliderRef}
              id={lineHeightId}
              type="range"
              min={EDITOR_LINE_HEIGHT_RANGE.min}
              max={EDITOR_LINE_HEIGHT_RANGE.max}
              step={EDITOR_LINE_HEIGHT_RANGE.step}
              value={draft.lineHeight}
              aria-valuetext={`${draft.lineHeight.toFixed(2)} 倍行距`}
              style={sliderVars(
                EDITOR_LINE_HEIGHT_RANGE.min,
                EDITOR_LINE_HEIGHT_RANGE.max,
                draft.lineHeight
              )}
              onChange={(e) =>
                updateTypographyDraft({ lineHeight: Number(e.target.value) })
              }
              className="ln-range"
            />
          </div>

          {/* Page Width Slider */}
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center justify-between text-[12.5px]">
              <label htmlFor={pageWidthId} className="text-[var(--ink-primary)] font-medium">
                页宽
              </label>
              <div className="flex items-center gap-1.5 tabular-nums">
                {draft.pageWidth === DEFAULT_EDITOR_PAGE_WIDTH && (
                  <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--ink-muted)]">
                    默认
                  </span>
                )}
                <span className="text-[var(--ink-primary)] font-medium min-w-[4.4em] text-right">
                  {draft.pageWidth} px
                </span>
              </div>
            </div>
            <input
              id={pageWidthId}
              type="range"
              min={EDITOR_PAGE_WIDTH_RANGE.min}
              max={EDITOR_PAGE_WIDTH_RANGE.max}
              step={EDITOR_PAGE_WIDTH_RANGE.step}
              value={draft.pageWidth}
              aria-valuetext={`${draft.pageWidth} 像素`}
              style={sliderVars(
                EDITOR_PAGE_WIDTH_RANGE.min,
                EDITOR_PAGE_WIDTH_RANGE.max,
                draft.pageWidth
              )}
              onChange={(e) =>
                updateTypographyDraft({ pageWidth: Number(e.target.value) })
              }
              className="ln-range"
            />
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-[var(--border-hairline)]">
          <button
            type="button"
            onClick={resetTypographyDraft}
            disabled={isDefault}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40 disabled:pointer-events-none transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>还原默认值</span>
          </button>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={cancelTypographyAdjust}
              className="px-3 py-1.5 rounded-md text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
            >
              取消
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="flex items-center gap-1 px-3 py-1.5 rounded-md text-[12px] font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white transition-colors"
            >
              <Check className="w-3.5 h-3.5" />
              <span>保存</span>
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
