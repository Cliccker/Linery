import { useEffect, useRef, useState } from 'react';
import { Send, Settings2, X } from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import { api, extractErrorMessage } from '../../lib/tauri';
import { Button, IconButton } from '../../components/ui';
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
      showToast('已发送至 flomo 并同步到本地', 'success');
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: submitting ? 'none' : 'any' } as Record<string, string>)}
      aria-labelledby="flomo-composer-title"
      onCancel={(e) => {
        if (submitting) e.preventDefault();
      }}
      onClose={() => setOpen(false)}
      className="ln-dialog"
    >
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-hairline)]">
        <div>
          <h1
            id="flomo-composer-title"
            className="text-[15px] font-semibold text-[var(--ink-primary)]"
          >
            新建 flomo 卡片
          </h1>
          <p className="text-[12px] text-[var(--ink-secondary)] mt-0.5">
            输入 <code className="px-1 rounded bg-[var(--bg-subtle)]">#标签</code> 自动识别，按{' '}
            <kbd className="px-1 rounded bg-[var(--bg-subtle)]">Ctrl+Enter</kbd> 发送
          </p>
        </div>
        <IconButton
          tone="danger"
          disabled={submitting}
          onClick={() => setOpen(false)}
          aria-label="关闭弹窗"
          className="p-1.5"
        >
          <X className="w-4 h-4" />
        </IconButton>
      </div>

      <div className="px-5 py-4 flex flex-col gap-3">
        {open && (
          <FlomoNoteEditor
            value={draft}
            onChange={setDraft}
            onSubmit={handleSend}
            onCancel={() => {
              if (!submitting) setOpen(false);
            }}
            minRows={5}
            disabled={submitting}
          />
        )}

        {errorMsg && (
          <div role="alert" className="ln-notice ln-notice-danger flex flex-col gap-2">
            <span className="whitespace-pre-wrap">{errorMsg}</span>
            <Button
              variant="default"
              size="xs"
              icon={<Settings2 className="w-3 h-3" />}
              onClick={() => {
                setOpen(false);
                openSettingsModal('plugins');
              }}
              className="self-start"
            >
              前往「设置 → 插件」配置凭证
            </Button>
          </div>
        )}
      </div>

      <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-[var(--border-hairline)] bg-[var(--bg-sidebar)]">
        <Button
          variant="ghost"
          size="md"
          disabled={submitting}
          onClick={() => setOpen(false)}
        >
          取消
        </Button>
        <Button
          variant="primary"
          size="md"
          loading={submitting}
          disabled={!draft.trim()}
          icon={<Send className="w-3.5 h-3.5" />}
          onClick={handleSend}
        >
          {submitting ? '发送中…' : '发送到 flomo'}
        </Button>
      </div>
    </dialog>
  );
}
