import { useEffect, useRef, useState } from 'react';
import { Send, Settings2, X } from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import { api, extractErrorMessage } from '../../lib/tauri';
import { FlomoNoteEditor } from './FlomoNoteEditor';

export function FlomoComposerModal() {
  const open = useAppStore((s) => s.flomoComposerOpen);
  const draft = useAppStore((s) => s.flomoComposerDraft);
  const setOpen = useAppStore((s) => s.setFlomoComposerOpen);
  const setDraft = useAppStore((s) => s.setFlomoComposerDraft);
  const openSettingsModal = useAppStore((s) => s.openSettingsModal);
  const showToast = useAppStore((s) => s.showToast);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setErrorMsg(null);
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleSend = async () => {
    if (!draft.trim() || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await api.flomoCreateMemo(draft);
      const state = useAppStore.getState();
      const [memos, tags, stats] = await Promise.all([
        api.flomoQueryMemos({
          query: state.flomoSearch,
          tag: state.flomoSelectedTag,
          limit: 80,
          offset: 0,
        }),
        api.flomoListTags(),
        api.flomoGetStats(),
      ]);
      state.setFlomoMemos(memos);
      state.setFlomoTags(tags);
      state.setFlomoStats(stats);
      setDraft('');
      setOpen(false);
      showToast('已写入 flomo 云端并同步至本地卡片库', 'success');
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="flomo-composer-title"
      onClose={() => setOpen(false)}
      className="ln-dialog"
    >
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-hairline)]">
        <div>
          <h1
            id="flomo-composer-title"
            className="text-[15px] font-semibold text-[var(--ink-primary)]"
          >
            写入 flomo 灵感卡片
          </h1>
          <p className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
            输入 <code className="px-1 rounded bg-[var(--bg-subtle)]">#标签</code> 自动渲染，按{' '}
            <kbd className="px-1 rounded bg-[var(--bg-subtle)]">Ctrl+Enter</kbd> 发送至 flomo 云端
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="关闭速记窗口"
          className="p-1.5 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-5 py-4 flex flex-col gap-3">
        <FlomoNoteEditor
          value={draft}
          onChange={setDraft}
          onSubmit={handleSend}
          onCancel={() => setOpen(false)}
          minRows={5}
          disabled={submitting}
        />

        {errorMsg && (
          <div className="p-3 rounded-lg bg-[var(--accent-soft)] border border-[var(--danger)] text-[12px] text-[var(--danger)] flex flex-col gap-2">
            <span className="whitespace-pre-wrap">{errorMsg}</span>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                openSettingsModal('plugins');
              }}
              className="self-start inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--ink-primary)] text-[11.5px]"
            >
              <Settings2 className="w-3 h-3" />
              <span>前往「设置 → 插件」配置 flomo 凭证</span>
            </button>
          </div>
        )}
      </div>

      <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-[var(--border-hairline)] bg-[var(--bg-sidebar)]">
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="px-3.5 py-1.5 rounded-md text-[13px] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
        >
          取消
        </button>
        <button
          type="button"
          disabled={submitting || !draft.trim()}
          onClick={handleSend}
          className="flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-white text-[13px] font-medium transition-colors"
        >
          <Send className="w-3.5 h-3.5" />
          <span>{submitting ? '正在写入云端…' : '发送到 flomo'}</span>
        </button>
      </div>
    </dialog>
  );
}
