import { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import { api, extractErrorMessage } from '../../lib/tauri';
import { APP_NAME, APP_VERSION, GITHUB_RELEASES_URL } from '../../lib/appInfo';
import { Button, IconButton } from '../ui';
import { ReleaseNotesMarkdown } from './ReleaseNotesMarkdown';
import type { UpdateProgressEvent } from '../../types';

interface UpdateDialogProps {
  onManualRecheck: () => void;
  onSaveBeforeUpdate: () => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function UpdateDialog({
  onManualRecheck,
  onSaveBeforeUpdate,
}: UpdateDialogProps) {
  const open = useAppStore((s) => s.updateModalOpen);
  const checking = useAppStore((s) => s.updateChecking);
  const info = useAppStore((s) => s.updateInfo);
  const checkError = useAppStore((s) => s.updateCheckError);
  const preferences = useAppStore((s) => s.preferences);
  const isDirty = useAppStore((s) => s.isDirty);
  const currentFilePath = useAppStore((s) => s.currentFilePath);

  const setOpen = useAppStore((s) => s.setUpdateModalOpen);
  const setPreferences = useAppStore((s) => s.setPreferences);
  const showToast = useAppStore((s) => s.showToast);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const dontRemindRef = useRef(false);
  const updateStartedRef = useRef(false);

  const [dontRemind, setDontRemind] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [progress, setProgress] = useState<UpdateProgressEvent | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  const [showDraftWarning, setShowDraftWarning] = useState(false);

  const isLockedStage =
    updating &&
    (progress?.stage === 'verifying' ||
      progress?.stage === 'installing' ||
      progress?.stage === 'restarting');

  useEffect(() => {
    dontRemindRef.current = dontRemind;
  }, [dontRemind]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setDontRemind(false);
      dontRemindRef.current = false;
      updateStartedRef.current = false;
      setInstallError(null);
      setProgress(null);
      setShowDraftWarning(false);
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    listen<UpdateProgressEvent>('updater:progress', (event) => {
      setProgress(event.payload);
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const commitDismissPreferenceIfNeeded = () => {
    if (
      dontRemindRef.current &&
      !updateStartedRef.current &&
      useAppStore.getState().preferences.autoCheckUpdate
    ) {
      setPreferences({ autoCheckUpdate: false });
      api.setSetting('pref.autoCheckUpdate', 'false').catch(() => {});
      showToast('已关闭启动更新提醒，可随时在「文件 → 检查更新」手动检查', 'info');
    }
    dontRemindRef.current = false;
    setDontRemind(false);
  };

  const handleClose = () => {
    if (isLockedStage) return;
    if (updating) {
      api.updaterCancel().catch(() => {});
    }
    commitDismissPreferenceIfNeeded();
    setOpen(false);
  };

  const runInstall = async (bypassDraftWarning = false) => {
    setInstallError(null);

    const state = useAppStore.getState();
    if (state.isDirty && state.currentFilePath) {
      await onSaveBeforeUpdate();
      const afterSave = useAppStore.getState();
      if (afterSave.externalConflict || afterSave.isDirty) {
        setInstallError('当前文档尚未完成保存，请先处理保存后再更新。');
        return;
      }
    } else if (state.isDirty && !state.currentFilePath && !bypassDraftWarning) {
      setShowDraftWarning(true);
      return;
    }

    setShowDraftWarning(false);
    setUpdating(true);
    updateStartedRef.current = true;
    setProgress({
      stage: 'downloading',
      downloadedBytes: 0,
      totalBytes: info?.downloadSize ?? null,
      percent: null,
      message: '正在准备下载更新包…',
    });

    try {
      await api.updaterInstall();
    } catch (err) {
      const msg = extractErrorMessage(err);
      setUpdating(false);
      updateStartedRef.current = false;
      setProgress(null);
      if (msg.includes('已取消')) {
        showToast('已取消下载更新', 'info');
      } else {
        setInstallError(msg);
      }
    }
  };

  const handleSaveDraftFirst = async () => {
    await onSaveBeforeUpdate();
    if (!useAppStore.getState().isDirty) {
      setShowDraftWarning(false);
    }
  };

  const handleCancelDownload = () => {
    api.updaterCancel().catch(() => {});
  };

  const releaseUrl = info?.releaseUrl || GITHUB_RELEASES_URL;
  const currentVersion = info?.currentVersion || APP_VERSION;
  const showAvailableView = !checking && !checkError && Boolean(info?.available);
  const showUpToDateView = !checking && !checkError && info !== null && !info.available;

  const dialogTitle = checking
    ? '检查更新'
    : showAvailableView
    ? '发现新版本'
    : showUpToDateView
    ? '已是最新版本'
    : '检查更新';

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: isLockedStage ? 'none' : 'any' } as Record<string, string>)}
      aria-labelledby="update-dialog-title"
      onCancel={(e) => {
        if (isLockedStage) {
          e.preventDefault();
        }
      }}
      onClose={() => {
        commitDismissPreferenceIfNeeded();
        setOpen(false);
      }}
      className="ln-dialog !max-w-[min(480px,92vw)]"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-hairline)] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <h1
            id="update-dialog-title"
            className="text-[15px] font-semibold text-[var(--ink-primary)] truncate"
          >
            {dialogTitle}
          </h1>
          {info?.isPortable && (
            <span className="ln-badge shrink-0">便携版</span>
          )}
        </div>
        <IconButton
          tone="danger"
          disabled={isLockedStage}
          onClick={handleClose}
          aria-label="关闭更新窗口"
          className="p-1.5"
        >
          <X className="w-4 h-4" />
        </IconButton>
      </div>

      {/* Body */}
      <div className="ln-scroll overflow-y-auto px-5 py-4 flex flex-col gap-3.5 text-[13px]">
        {/* Checking state */}
        {checking && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-3 py-6 justify-center text-[var(--ink-secondary)]"
          >
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
            <span>正在检查最新版本…</span>
          </div>
        )}

        {/* Check error state */}
        {!checking && checkError && (
          <div className="flex flex-col gap-3">
            <div role="alert" className="ln-notice ln-notice-danger flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{checkError}</span>
            </div>
            <p className="text-[12px] text-[var(--ink-secondary)]">
              当前版本：{APP_NAME} v{currentVersion}
            </p>
          </div>
        )}

        {/* Already up to date */}
        {showUpToDateView && (
          <div className="flex flex-col gap-2 py-2">
            <div className="flex items-center gap-2 text-[var(--sage)] font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>当前已是最新版本</span>
            </div>
            <p className="text-[12.5px] text-[var(--ink-secondary)] tabular-nums">
              {APP_NAME} v{currentVersion}
              {info?.isPortable ? '（绿色便携版）' : ''}
            </p>
          </div>
        )}

        {/* Update available */}
        {showAvailableView && info && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 tabular-nums font-mono text-[13px]">
                <span className="ln-badge">v{info.currentVersion}</span>
                <span className="text-[var(--ink-muted)]" aria-hidden="true">
                  →
                </span>
                <span className="px-2 py-0.5 rounded-full bg-[var(--accent-soft)] border border-[var(--accent)]/25 text-[var(--accent)] text-[11.5px] font-semibold">
                  v{info.latestVersion}
                </span>
              </div>
              <div className="flex items-center gap-2 text-[11.5px] text-[var(--ink-muted)] tabular-nums">
                {info.publishedAt && <span>{info.publishedAt}</span>}
                {info.downloadSize ? (
                  <span>{formatBytes(info.downloadSize)}</span>
                ) : null}
              </div>
            </div>

            {info.notes && (
              <div className="ln-scroll max-h-[200px] overflow-y-auto rounded-lg bg-[var(--bg-sidebar)] border border-[var(--border-hairline)] p-3 text-[12.5px] text-[var(--ink-secondary)]">
                <ReleaseNotesMarkdown markdown={info.notes} />
              </div>
            )}

            {info.isPortable && !updating && (
              <p className="text-[12px] text-[var(--ink-secondary)] leading-relaxed">
                更新将自动下载新版本并替换当前主程序，本地 <code>data</code> 目录中的文稿与插件数据保持不变。
              </p>
            )}

            {/* Unsaved draft guard */}
            {showDraftWarning && isDirty && !currentFilePath && !updating && (
              <div role="alert" className="ln-notice ln-notice-warning flex flex-col gap-2">
                <p className="leading-relaxed">
                  当前有尚未保存的草稿，更新后将自动重启应用。建议先保存文档再继续更新。
                </p>
                <div className="flex items-center gap-2">
                  <Button variant="default" size="xs" onClick={handleSaveDraftFirst}>
                    先保存文档
                  </Button>
                  <Button variant="ghost" size="xs" onClick={() => runInstall(true)}>
                    仍继续更新
                  </Button>
                </div>
              </div>
            )}

            {/* Download / Verify / Install progress */}
            {updating && progress && (
              <div className="flex flex-col gap-2 pt-1">
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-center justify-between gap-2 text-[12px] text-[var(--ink-secondary)] tabular-nums"
                >
                  <span>{progress.message}</span>
                  {progress.stage === 'downloading' && (
                    <span className="shrink-0 font-mono text-[11.5px]">
                      {progress.totalBytes
                        ? `${formatBytes(progress.downloadedBytes)} / ${formatBytes(
                            progress.totalBytes
                          )}${progress.percent !== null ? ` · ${progress.percent}%` : ''}`
                        : formatBytes(progress.downloadedBytes)}
                    </span>
                  )}
                </div>
                {progress.stage === 'downloading' && progress.percent !== null ? (
                  <progress
                    aria-label="更新下载进度"
                    className="ln-progress"
                    max={100}
                    value={progress.percent}
                  />
                ) : (
                  <progress aria-label="更新处理进度" className="ln-progress" />
                )}
              </div>
            )}

            {/* Install error */}
            {installError && !updating && (
              <div role="alert" className="ln-notice ln-notice-danger flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{installError}</span>
              </div>
            )}
          </>
        )}
      </div>

      {/* Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-t border-[var(--border-hairline)] bg-[var(--bg-sidebar)] shrink-0">
        {/* Left side: "Don't remind on startup" checkbox or subtle hint */}
        <div className="min-w-0">
          {showAvailableView && !updating && preferences.autoCheckUpdate && (
            <label className="inline-flex items-center gap-2 cursor-pointer text-[12px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] select-none">
              <input
                type="checkbox"
                checked={dontRemind}
                onChange={(e) => setDontRemind(e.target.checked)}
                className="w-3.5 h-3.5 accent-[var(--accent)]"
              />
              <span>启动时不再提醒</span>
            </label>
          )}
          {showAvailableView && !updating && !preferences.autoCheckUpdate && (
            <span className="text-[11.5px] text-[var(--ink-muted)]">
              已关闭启动提醒，可在设置中重新开启
            </span>
          )}
        </div>

        {/* Right side: Action buttons */}
        <div className="flex items-center gap-2 ml-auto">
          {checking && (
            <Button variant="ghost" size="sm" onClick={handleClose}>
              关闭
            </Button>
          )}

          {!checking && checkError && (
            <>
              <Button
                variant="default"
                size="sm"
                icon={<ExternalLink className="w-3.5 h-3.5" />}
                onClick={() => openUrl(releaseUrl)}
              >
                前往下载页
              </Button>
              <Button
                variant="primary"
                size="sm"
                autoFocus
                icon={<RefreshCw className="w-3.5 h-3.5" />}
                onClick={onManualRecheck}
              >
                重新检查
              </Button>
            </>
          )}

          {showUpToDateView && (
            <>
              <Button
                variant="default"
                size="sm"
                icon={<ExternalLink className="w-3.5 h-3.5" />}
                onClick={() => openUrl(releaseUrl)}
              >
                查看版本记录
              </Button>
              <Button variant="primary" size="sm" autoFocus onClick={handleClose}>
                关闭
              </Button>
            </>
          )}

          {showAvailableView && info && !updating && (
            <>
              {installError && (
                <Button
                  variant="default"
                  size="sm"
                  icon={<ExternalLink className="w-3.5 h-3.5" />}
                  onClick={() => openUrl(releaseUrl)}
                >
                  前往下载页
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={handleClose}>
                稍后更新
              </Button>
              {info.canAutoInstall ? (
                <Button
                  variant="primary"
                  size="sm"
                  autoFocus
                  icon={<Download className="w-3.5 h-3.5" />}
                  onClick={() => runInstall(false)}
                >
                  {installError ? '重试更新' : '立即更新'}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="sm"
                  autoFocus
                  icon={<ExternalLink className="w-3.5 h-3.5" />}
                  onClick={() => openUrl(releaseUrl)}
                >
                  前往下载页
                </Button>
              )}
            </>
          )}

          {showAvailableView && updating && (
            <Button
              variant="default"
              size="sm"
              disabled={isLockedStage}
              onClick={handleCancelDownload}
            >
              {isLockedStage ? '正在安装…' : '取消下载'}
            </Button>
          )}
        </div>
      </div>
    </dialog>
  );
}
