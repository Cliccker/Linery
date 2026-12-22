import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import {
  CheckCircle2,
  CircleDashed,
  Download,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import { api, extractErrorMessage } from '../../lib/tauri';
import type { AsrDownloadProgress } from '../../types';
import { formatBytes, useTranscribeStore } from './useTranscribeStore';

export function TranscribePluginSettings() {
  const showToast = useAppStore((s) => s.showToast);

  const status = useTranscribeStore((s) => s.status);
  const statusLoading = useTranscribeStore((s) => s.statusLoading);
  const config = useTranscribeStore((s) => s.config);
  const downloading = useTranscribeStore((s) => s.downloading);
  const downloadProgress = useTranscribeStore((s) => s.downloadProgress);

  const loadConfigAndStatus = useTranscribeStore((s) => s.loadConfigAndStatus);
  const refreshStatus = useTranscribeStore((s) => s.refreshStatus);
  const setDownloading = useTranscribeStore((s) => s.setDownloading);
  const setDownloadProgress = useTranscribeStore((s) => s.setDownloadProgress);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!status) {
      loadConfigAndStatus();
    }
  }, [status, loadConfigAndStatus]);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    listen<AsrDownloadProgress>('asr:download-progress', (ev) => {
      setDownloadProgress(ev.payload);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, [setDownloadProgress]);

  const handleDownload = async () => {
    setDownloading(true);
    setErrorMsg(null);
    setDownloadProgress(null);
    try {
      await api.asrDownloadAssets({
        customEnginePath: config.customEnginePath || null,
        customMirrorPrefix: config.customMirrorPrefix || null,
      });
      await refreshStatus();
      showToast('语音识别包已就绪', 'success');
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setDownloading(false);
    }
  };

  const handleCancelDownload = async () => {
    await api.asrCancelDownload().catch(() => {});
  };

  const pct =
    downloadProgress && downloadProgress.totalBytes && downloadProgress.totalBytes > 0
      ? Math.min(
          100,
          Math.round((downloadProgress.downloadedBytes / downloadProgress.totalBytes) * 100)
        )
      : null;

  return (
    <div className="mt-3 pt-3 border-t border-[var(--border-hairline)] space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-[12.5px] font-medium text-[var(--ink-primary)] flex items-center gap-1.5">
            {status?.ready ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-[var(--sage)]" />
                <span>语音识别包已就绪</span>
              </>
            ) : (
              <>
                <CircleDashed className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                <span>尚未下载语音识别包</span>
              </>
            )}
          </div>
          <p className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
            下载后即可在本机离线转写音视频（约 260 MB），本地数据可在下方统一清理。
          </p>
        </div>
        <button
          type="button"
          disabled={statusLoading || downloading}
          onClick={() => refreshStatus()}
          className="shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-md text-[11.5px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)] disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${statusLoading ? 'animate-spin' : ''}`} />
          <span>重新检测</span>
        </button>
      </div>

      {/* Download Progress */}
      {downloading && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11.5px] text-[var(--ink-secondary)]">
            <span className="truncate">
              {downloadProgress?.message || '正在准备下载…'}
            </span>
            <span className="shrink-0 font-mono text-[11px] tabular-nums">
              {downloadProgress && downloadProgress.downloadedBytes > 0
                ? downloadProgress.totalBytes
                  ? `${formatBytes(downloadProgress.downloadedBytes)} / ${formatBytes(downloadProgress.totalBytes)}`
                  : formatBytes(downloadProgress.downloadedBytes)
                : ''}
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-[var(--bg-elevated)] overflow-hidden">
            <div
              className="h-full bg-[var(--accent)] transition-all duration-150"
              style={{ width: pct !== null ? `${pct}%` : '35%' }}
            />
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="text-[11.5px] text-[var(--danger)] bg-[var(--bg-elevated)] border border-[var(--danger)]/30 rounded-md px-2.5 py-1.5">
          {errorMsg}
        </div>
      )}

      {/* Action buttons */}
      <div className="flex flex-wrap items-center gap-2">
        {!downloading ? (
          <button
            type="button"
            onClick={handleDownload}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{status?.ready ? '检查完整性' : '下载识别包'}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={handleCancelDownload}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] text-[var(--ink-primary)]"
          >
            <XCircle className="w-3.5 h-3.5" />
            <span>取消下载</span>
          </button>
        )}
      </div>
    </div>
  );
}
