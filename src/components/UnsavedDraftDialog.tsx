import { useEffect, useRef } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { Button, IconButton } from './ui';
import type { UnsavedDraftChoice } from '../lib/documentGuard';

interface UnsavedDraftDialogProps {
  open: boolean;
  fileName: string;
  onResolve: (choice: UnsavedDraftChoice) => void;
}

export function UnsavedDraftDialog({
  open,
  fileName,
  onResolve,
}: UnsavedDraftDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const resolvedRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      resolvedRef.current = false;
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const finish = (choice: UnsavedDraftChoice) => {
    if (resolvedRef.current) return;
    resolvedRef.current = true;
    onResolve(choice);
  };

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="unsaved-draft-dialog-title"
      onClose={() => finish('cancel')}
      className="ln-dialog !max-w-[min(420px,92vw)]"
    >
      <div className="relative flex items-start gap-3 px-6 pt-5 pb-4 shrink-0">
        <div className="w-9 h-9 rounded-lg bg-[var(--amber-soft)] border border-[var(--amber-border)] text-[var(--amber)] flex items-center justify-center shrink-0">
          <AlertTriangle className="w-4 h-4" aria-hidden="true" />
        </div>

        <div className="min-w-0 flex-1 pr-7">
          <h1
            id="unsaved-draft-dialog-title"
            className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--ink-primary)]"
          >
            是否保存当前草稿
          </h1>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--ink-secondary)]">
            「{fileName}」包含尚未保存的内容。继续操作后，未保存的更改将被丢弃。
          </p>
        </div>

        <IconButton
          tone="danger"
          onClick={() => finish('cancel')}
          aria-label="关闭窗口"
          className="absolute top-4 right-4 p-1.5"
        >
          <X className="w-4 h-4" />
        </IconButton>
      </div>

      <div className="flex items-center justify-end gap-2 px-6 py-3.5 border-t border-[var(--border-hairline)] bg-[var(--bg-sidebar)]/65 shrink-0">
        <Button variant="ghost" size="sm" onClick={() => finish('cancel')}>
          取消
        </Button>
        <Button variant="danger-outline" size="sm" onClick={() => finish('discard')}>
          放弃更改
        </Button>
        <Button variant="primary" size="sm" autoFocus onClick={() => finish('save')}>
          保存草稿
        </Button>
      </div>
    </dialog>
  );
}
