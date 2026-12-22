import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { confirm, open as openDialog } from '@tauri-apps/plugin-dialog';
import {
  CheckCircle2,
  CircleDashed,
  Download,
  FolderOpen,
  RefreshCw,
  Trash2,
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
  const updateConfig = useTranscribeStore((s) => s.updateConfig);
  const setDownloading = useTranscribeStore((s) => s.setDownloading);
  const setDownloadProgress = useTranscribeStore((s) => s.setDownloadProgress);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    loadConfigAndStatus();
  }, [loadConfigAndStatus]);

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
      showToast('本地语音模型与推理引擎已就绪', 'success');
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setDownloading(false);
    }
  };

  const handleCancelDownload = async () => {
    await api.asrCancelDownload().catch(() => {});
  };

  const handleDeleteAssets = async () => {
    const ok = await confirm('删除本地模型与引擎后可随时重新下载，是否继续？', {
      title: '确认删除本地模型',
      kind: 'warning',
      okLabel: '删除',
      cancelLabel: '取消',
    });
    if (!ok) return;

    setErrorMsg(null);
    try {
      const reclaimed = await api.asrDeleteAssets();
      await refreshStatus();
      showToast(`已清理本地模型，释放 ${formatBytes(reclaimed)}`, 'info');
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    }
  };

  const handlePickBinary = async (field: 'customEnginePath' | 'customFfmpegPath', title: string) => {
    const picked = await openDialog({ title, multiple: false, directory: false });
    if (!picked || typeof picked !== 'string') return;
    updateConfig({ [field]: picked });
    setTimeout(() => {
      refreshStatus();
    }, 50);
  };

  const pct =
    downloadProgress && downloadProgress.totalBytes && downloadProgress.totalBytes > 0
      ? Math.min(
          100,
          Math.round((downloadProgress.downloadedBytes / downloadProgress.totalBytes) * 100)
        )
      : null;

  return (
    <div className="space-y-4">
      {/* Status Overview */}
      <div className="p-3 rounded-lg bg-[var(--bg-subtle)]/60 border border-[var(--border-hairline)] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[12.5px] font-medium text-[var(--ink-primary)] flex items-center gap-1.5">
              {status?.ready ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-[var(--sage)]" />
                  <span>本地识别环境已就绪</span>
                </>
              ) : (
                <>
                  <CircleDashed className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
                  <span>尚未下载模型或推理引擎</span>
                </>
              )}
            </div>
            <p className="text-[11.5px] text-[var(--ink-muted)] mt-0.5">
              使用 SenseVoice-Small (int8) + Silero VAD，纯本地离线转写，优先从国内 ModelScope 镜像按需下载（约 260 MB）。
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

        {/* Checklist */}
        {status && (
          <div className="space-y-1 pt-1 border-t border-[var(--border-hairline)]">
            {status.items.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between text-[11.5px] gap-2"
              >
                <span className="flex items-center gap-1.5 text-[var(--ink-secondary)] min-w-0 truncate">
                  {item.ready ? (
                    <CheckCircle2 className="w-3 h-3 shrink-0 text-[var(--sage)]" />
                  ) : (
                    <CircleDashed className="w-3 h-3 shrink-0 text-[var(--ink-muted)]" />
                  )}
                  <span className="truncate">{item.name}</span>
                </span>
                <span className="shrink-0 font-mono text-[11px] text-[var(--ink-muted)]">
                  {item.ready ? formatBytes(item.sizeBytes) : '未安装'}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Storage info */}
        {status && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-hairline)] text-[11px] text-[var(--ink-muted)]">
            <span className="truncate" title={status.storageDir}>
              存储位置：{status.storageDir}
            </span>
            {status.totalBytes > 0 && (
              <span className="shrink-0">已占用 {formatBytes(status.totalBytes)}</span>
            )}
          </div>
        )}

        {/* Download Progress */}
        {downloading && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-[11.5px] text-[var(--ink-secondary)]">
              <span className="truncate">
                {downloadProgress?.message || '正在连接下载源…'}
              </span>
              <span className="shrink-0 font-mono text-[11px]">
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
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {!downloading ? (
            <button
              type="button"
              onClick={handleDownload}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{status?.ready ? '检查并补全缺失文件' : '下载模型与引擎'}</span>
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

          {status && status.totalBytes > 0 && !downloading && (
            <button
              type="button"
              onClick={handleDeleteAssets}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] text-[var(--danger)]"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>删除本地模型</span>
            </button>
          )}
        </div>
      </div>

      {/* Advanced options */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-[12.5px] font-medium text-[var(--ink-primary)]">推理线程数</div>
            <div className="text-[11.5px] text-[var(--ink-muted)]">
              默认根据 CPU 核心数自动分配，可在转写时降低线程数减少发热。
            </div>
          </div>
          <select
            value={config.numThreads}
            onChange={(e) => updateConfig({ numThreads: Number(e.target.value) })}
            className="px-2.5 py-1 rounded-md text-[12px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--ink-primary)]"
          >
            <option value={0}>自动</option>
            <option value={2}>2 线程</option>
            <option value={4}>4 线程</option>
            <option value={6}>6 线程</option>
            <option value={8}>8 线程</option>
          </select>
        </div>

        <div className="space-y-1">
          <label className="block text-[12px] font-medium text-[var(--ink-primary)]">
            自定义 GitHub 镜像前缀（可选）
          </label>
          <input
            type="text"
            value={config.customMirrorPrefix}
            onChange={(e) => updateConfig({ customMirrorPrefix: e.target.value })}
            placeholder="留空则自动使用内置国内镜像，例如 https://gh-proxy.org/"
            className="w-full px-2.5 py-1.5 rounded-md text-[12px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)]"
          />
        </div>

        <div className="space-y-1">
          <label className="block text-[12px] font-medium text-[var(--ink-primary)]">
            自定义推理引擎路径（可选）
          </label>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={config.customEnginePath}
              onChange={(e) => updateConfig({ customEnginePath: e.target.value })}
              onBlur={() => refreshStatus()}
              placeholder="留空则使用插件自动下载的 sherpa-onnx-vad-with-offline-asr"
              className="flex-1 px-2.5 py-1.5 rounded-md text-[12px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)]"
            />
            <button
              type="button"
              onClick={() => handlePickBinary('customEnginePath', '选择本地 sherpa-onnx 引擎')}
              className="px-2.5 py-1.5 rounded-md text-[12px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)]"
              title="浏览文件"
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <label className="block text-[12px] font-medium text-[var(--ink-primary)]">
              ffmpeg 兜底路径（可选）
            </label>
            <span className="text-[11px] text-[var(--ink-muted)]">
              {status?.ffmpegAvailable ? '已检测到 ffmpeg' : '未检测到（常见格式无需安装）'}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={config.customFfmpegPath}
              onChange={(e) => updateConfig({ customFfmpegPath: e.target.value })}
              onBlur={() => refreshStatus()}
              placeholder="内置解码支持 MP4/MOV/MKV/MP3/M4A/WAV/FLAC/OGG，冷门格式可指定 ffmpeg"
              className="flex-1 px-2.5 py-1.5 rounded-md text-[12px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)]"
            />
            <button
              type="button"
              onClick={() => handlePickBinary('customFfmpegPath', '选择 ffmpeg 可执行文件')}
              className="px-2.5 py-1.5 rounded-md text-[12px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] text-[var(--ink-secondary)]"
              title="浏览文件"
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
