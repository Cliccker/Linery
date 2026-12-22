import { useEffect, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import {
  AudioLines,
  Copy,
  Download,
  FileAudio,
  FilePlus2,
  FileText,
  Play,
  Settings,
  Square,
  X,
  XCircle,
} from 'lucide-react';
import { useAppStore } from '../../stores/useAppStore';
import { api, extractErrorMessage } from '../../lib/tauri';
import type {
  AsrDownloadProgress,
  AsrLanguage,
  AsrOutputFormat,
  AsrScenePreset,
  AsrTranscribeProgress,
} from '../../types';
import { formatBytes, formatDuration, useTranscribeStore } from './useTranscribeStore';

interface TranscribeModalProps {
  onInsertMarkdown?: (md: string) => void;
  onCreateDocumentWithContent?: (title: string, md: string) => void;
}

const LANGUAGE_OPTIONS: { value: AsrLanguage; label: string }[] = [
  { value: 'auto', label: '自动识别' },
  { value: 'zh', label: '中文' },
  { value: 'en', label: '英语' },
  { value: 'yue', label: '粤语' },
  { value: 'ja', label: '日语' },
  { value: 'ko', label: '韩语' },
];

const FORMAT_OPTIONS: { value: AsrOutputFormat; label: string }[] = [
  { value: 'paragraphs', label: '自然分段' },
  { value: 'timestamps', label: '带时间戳' },
];

const SCENE_OPTIONS: { value: AsrScenePreset; label: string; hint: string }[] = [
  {
    value: 'standard',
    label: '标准清晰',
    hint: '适用于清晰口述、播客、访谈等常规录音',
  },
  {
    value: 'live',
    label: '现场演出',
    hint: '已启用 95Hz 低频滤波、动态人声增强（抑掌声提轻声）与防场噪误切分',
  },
  {
    value: 'noisy',
    label: '嘈杂/远场',
    hint: '适用于远距离收音或背景噪音较明显的会议与环境录音',
  },
];

function extractBaseName(filePath: string): string {
  const parts = filePath.replace(/\\/g, '/').split('/');
  const file = parts[parts.length - 1] || '转写文稿';
  const dot = file.lastIndexOf('.');
  return dot > 0 ? file.slice(0, dot) : file;
}

export function TranscribeModal({
  onInsertMarkdown,
  onCreateDocumentWithContent,
}: TranscribeModalProps) {
  const showToast = useAppStore((s) => s.showToast);
  const openSettingsModal = useAppStore((s) => s.openSettingsModal);

  const open = useTranscribeStore((s) => s.modalOpen);
  const status = useTranscribeStore((s) => s.status);
  const config = useTranscribeStore((s) => s.config);
  const downloading = useTranscribeStore((s) => s.downloading);
  const downloadProgress = useTranscribeStore((s) => s.downloadProgress);
  const selectedFilePath = useTranscribeStore((s) => s.selectedFilePath);
  const language = useTranscribeStore((s) => s.language);
  const outputFormat = useTranscribeStore((s) => s.outputFormat);
  const scene = useTranscribeStore((s) => s.scene);
  const transcribing = useTranscribeStore((s) => s.transcribing);
  const transcribeProgress = useTranscribeStore((s) => s.transcribeProgress);
  const liveSegments = useTranscribeStore((s) => s.liveSegments);
  const resultMarkdown = useTranscribeStore((s) => s.resultMarkdown);
  const lastStats = useTranscribeStore((s) => s.lastStats);
  const errorMsg = useTranscribeStore((s) => s.errorMsg);

  const setModalOpen = useTranscribeStore((s) => s.setModalOpen);
  const loadConfigAndStatus = useTranscribeStore((s) => s.loadConfigAndStatus);
  const refreshStatus = useTranscribeStore((s) => s.refreshStatus);
  const setDownloading = useTranscribeStore((s) => s.setDownloading);
  const setDownloadProgress = useTranscribeStore((s) => s.setDownloadProgress);
  const setSelectedFilePath = useTranscribeStore((s) => s.setSelectedFilePath);
  const setLanguage = useTranscribeStore((s) => s.setLanguage);
  const setOutputFormat = useTranscribeStore((s) => s.setOutputFormat);
  const setScene = useTranscribeStore((s) => s.setScene);
  const setTranscribing = useTranscribeStore((s) => s.setTranscribing);
  const setTranscribeProgress = useTranscribeStore((s) => s.setTranscribeProgress);
  const appendLiveSegment = useTranscribeStore((s) => s.appendLiveSegment);
  const resetTranscriptionRun = useTranscribeStore((s) => s.resetTranscriptionRun);
  const setResultMarkdown = useTranscribeStore((s) => s.setResultMarkdown);
  const setLastStats = useTranscribeStore((s) => s.setLastStats);
  const setErrorMsg = useTranscribeStore((s) => s.setErrorMsg);

  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      loadConfigAndStatus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, loadConfigAndStatus]);

  useEffect(() => {
    let unlistenDl: (() => void) | null = null;
    let unlistenTr: (() => void) | null = null;

    listen<AsrDownloadProgress>('asr:download-progress', (ev) => {
      setDownloadProgress(ev.payload);
    }).then((fn) => {
      unlistenDl = fn;
    });

    listen<AsrTranscribeProgress>('asr:transcribe-progress', (ev) => {
      setTranscribeProgress(ev.payload);
      if (ev.payload.latestSegment) {
        appendLiveSegment(ev.payload.latestSegment);
      }
    }).then((fn) => {
      unlistenTr = fn;
    });

    return () => {
      if (unlistenDl) unlistenDl();
      if (unlistenTr) unlistenTr();
    };
  }, [appendLiveSegment, setDownloadProgress, setTranscribeProgress]);

  const handlePickMediaFile = async () => {
    const picked = await openDialog({
      title: '选择音视频文件',
      multiple: false,
      directory: false,
      filters: [
        {
          name: '音视频文件',
          extensions: [
            'mp4',
            'mov',
            'mkv',
            'webm',
            'm4a',
            'mp3',
            'wav',
            'flac',
            'ogg',
            'aac',
          ],
        },
        { name: '全部文件', extensions: ['*'] },
      ],
    });
    if (!picked || typeof picked !== 'string') return;
    setSelectedFilePath(picked);
  };

  const handleQuickDownload = async () => {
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

  const handleStartTranscribe = async () => {
    if (!selectedFilePath) {
      setErrorMsg('请先选择需要转写的音视频文件');
      return;
    }
    resetTranscriptionRun();
    setTranscribing(true);
    try {
      const res = await api.asrTranscribeFile({
        filePath: selectedFilePath,
        language,
        outputFormat,
        scene,
        numThreads: config.numThreads > 0 ? config.numThreads : null,
        customEnginePath: config.customEnginePath || null,
        customFfmpegPath: config.customFfmpegPath || null,
      });
      setResultMarkdown(res.markdown);
      setLastStats({
        durationSec: res.durationSec,
        elapsedSec: res.elapsedSec,
        segmentCount: res.segments.length,
      });
      if (!res.markdown.trim()) {
        showToast('转写完成，但未检测到有效语音内容', 'info');
      } else {
        showToast(`转写完成，共识别 ${res.segments.length} 段语音`, 'success');
      }
    } catch (err) {
      setErrorMsg(extractErrorMessage(err));
    } finally {
      setTranscribing(false);
    }
  };

  const handleCancelTranscribe = async () => {
    await api.asrCancelTranscribe().catch(() => {});
  };

  const handleInsertCurrent = () => {
    if (!resultMarkdown.trim() || !onInsertMarkdown) return;
    onInsertMarkdown(resultMarkdown.trim());
    setModalOpen(false);
    showToast('已插入当前文档', 'success');
  };

  const handleCreateDoc = () => {
    if (!resultMarkdown.trim() || !onCreateDocumentWithContent) return;
    const baseName = selectedFilePath ? extractBaseName(selectedFilePath) : '转写文稿';
    const content = `# ${baseName}\n\n${resultMarkdown.trim()}\n`;
    onCreateDocumentWithContent(baseName, content);
    setModalOpen(false);
    showToast('已新建转写文档', 'success');
  };

  const handleCopy = async () => {
    if (!resultMarkdown.trim()) return;
    try {
      await navigator.clipboard.writeText(resultMarkdown.trim());
      showToast('已复制全文到剪贴板', 'success');
    } catch {
      showToast('复制失败，请手动全选复制', 'error');
    }
  };

  const livePreviewText = transcribing
    ? liveSegments
        .map((seg) =>
          outputFormat === 'timestamps'
            ? `[${formatDuration(seg.startSec)}] ${seg.text}`
            : seg.text
        )
        .join('\n\n')
    : resultMarkdown;

  const dlPct =
    downloadProgress && downloadProgress.totalBytes && downloadProgress.totalBytes > 0
      ? Math.min(
          100,
          Math.round((downloadProgress.downloadedBytes / downloadProgress.totalBytes) * 100)
        )
      : null;

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="transcribe-modal-title"
      onClose={() => setModalOpen(false)}
      onClick={(e) => {
        if (e.target === dialogRef.current) setModalOpen(false);
      }}
      className="ln-dialog !max-w-[min(660px,94vw)] !max-h-[86vh]"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-hairline)] shrink-0">
        <div className="flex items-center gap-2">
          <AudioLines className="w-4 h-4 text-[var(--accent)]" />
          <h1
            id="transcribe-modal-title"
            className="text-[15px] font-semibold text-[var(--ink-primary)]"
          >
            音视频转文字
          </h1>
          <span className="text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--ink-muted)]">
            本地离线
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setModalOpen(false);
              openSettingsModal('plugins');
            }}
            title="打开插件设置"
            aria-label="打开插件设置"
            className="p-1.5 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
          >
            <Settings className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setModalOpen(false)}
            aria-label="关闭窗口"
            className="p-1.5 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
        {/* Onboarding when models are missing */}
        {status && !status.ready && (
          <div className="p-3.5 rounded-lg bg-[var(--accent-soft)]/50 border border-[var(--accent)]/30 space-y-2.5">
            <div className="text-[13px] font-medium text-[var(--ink-primary)]">
              首次使用需下载语音识别包（约 260 MB）
            </div>
            <p className="text-[12px] text-[var(--ink-secondary)] leading-relaxed">
              下载完成后，音视频转写均在本机离线运行，无需上传文件。
            </p>
            {downloading && (
              <div className="space-y-1">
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
                    style={{ width: dlPct !== null ? `${dlPct}%` : '35%' }}
                  />
                </div>
              </div>
            )}
            <div className="flex items-center gap-2">
              {!downloading ? (
                <button
                  type="button"
                  onClick={handleQuickDownload}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>下载识别包</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => api.asrCancelDownload().catch(() => {})}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--ink-primary)]"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>取消下载</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* File Picker */}
        <div className="p-3.5 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)]/40 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <FileAudio className="w-5 h-5 shrink-0 text-[var(--accent)]" />
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--ink-primary)] truncate">
                {selectedFilePath
                  ? selectedFilePath.replace(/\\/g, '/').split('/').pop()
                  : '尚未选择音视频文件'}
              </div>
              <div className="text-[11.5px] text-[var(--ink-muted)] truncate">
                {selectedFilePath || '支持 MP4 / MOV / MKV / MP3 / M4A / WAV / FLAC / OGG'}
              </div>
            </div>
          </div>
          <button
            type="button"
            disabled={transcribing}
            onClick={handlePickMediaFile}
            className="shrink-0 px-3 py-1.5 rounded-md text-[12px] font-medium border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] text-[var(--ink-primary)] disabled:opacity-50"
          >
            选择文件
          </button>
        </div>

        {/* Options & Start */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-[12px] text-[var(--ink-secondary)]">
              <span>语种</span>
              <select
                disabled={transcribing}
                value={language}
                onChange={(e) => setLanguage(e.target.value as AsrLanguage)}
                className="px-2 py-1 rounded-md text-[12px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--ink-primary)] disabled:opacity-50"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-[12px] text-[var(--ink-secondary)]">
              <span>场景</span>
              <select
                disabled={transcribing}
                value={scene}
                onChange={(e) => setScene(e.target.value as AsrScenePreset)}
                className="px-2 py-1 rounded-md text-[12px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--ink-primary)] disabled:opacity-50"
              >
                {SCENE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-[12px] text-[var(--ink-secondary)]">
              <span>排版</span>
              <select
                disabled={transcribing}
                value={outputFormat}
                onChange={(e) => setOutputFormat(e.target.value as AsrOutputFormat)}
                className="px-2 py-1 rounded-md text-[12px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--ink-primary)] disabled:opacity-50"
              >
                {FORMAT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {!transcribing ? (
            <button
              type="button"
              disabled={!status?.ready || !selectedFilePath || downloading}
              onClick={handleStartTranscribe}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-[12.5px] font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              <span>开始转写</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleCancelTranscribe}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-[12.5px] font-medium border border-[var(--danger)]/50 bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] text-[var(--danger)]"
            >
              <Square className="w-3.5 h-3.5" />
              <span>取消转写</span>
            </button>
          )}
        </div>

        <p className="text-[11.5px] text-[var(--ink-muted)] leading-relaxed -mt-1">
          {SCENE_OPTIONS.find((opt) => opt.value === scene)?.hint}
          {language === 'auto' ? '；若主语种明确（如中文），手动指定语种可减少短句误判。' : '。'}
        </p>

        {/* Progress Bar */}
        {transcribing && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[12px] text-[var(--ink-secondary)]">
              <span>{transcribeProgress?.message || '正在准备本地转写…'}</span>
              <span className="font-mono text-[11.5px]">
                {Math.round(transcribeProgress?.percent ?? 0)}%
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
              <div
                className="h-full bg-[var(--accent)] transition-all duration-200"
                style={{ width: `${Math.max(4, Math.round(transcribeProgress?.percent ?? 0))}%` }}
              />
            </div>
          </div>
        )}

        {/* Error banner */}
        {errorMsg && (
          <div className="text-[12px] text-[var(--danger)] bg-[var(--bg-subtle)] border border-[var(--danger)]/35 rounded-md px-3 py-2">
            {errorMsg}
          </div>
        )}

        {/* Result Preview / Editor */}
        {(transcribing || resultMarkdown || lastStats) && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[12px] text-[var(--ink-muted)]">
              <span>{transcribing ? '实时识别预览' : '转写结果（可直接微调）'}</span>
              {lastStats && !transcribing && (
                <span>
                  音频 {formatDuration(lastStats.durationSec)} · 耗时{' '}
                  {lastStats.elapsedSec.toFixed(1)} 秒 · {lastStats.segmentCount} 段
                </span>
              )}
            </div>
            <textarea
              value={livePreviewText}
              readOnly={transcribing}
              onChange={(e) => setResultMarkdown(e.target.value)}
              rows={9}
              placeholder={transcribing ? '正在识别语音，结果将逐段显示…' : '暂无转写结果'}
              className="w-full rounded-lg p-3 text-[13px] leading-relaxed bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--ink-primary)] resize-y focus:outline-none focus:border-[var(--accent)]"
            />
          </div>
        )}
      </div>

      {/* Footer Actions */}
      {resultMarkdown.trim() && !transcribing && (
        <div className="flex flex-wrap items-center justify-end gap-2 px-5 py-3 border-t border-[var(--border-hairline)] shrink-0 bg-[var(--bg-canvas)]">
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] text-[var(--ink-primary)]"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>复制全文</span>
          </button>
          {onCreateDocumentWithContent && (
            <button
              type="button"
              onClick={handleCreateDoc}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] text-[var(--ink-primary)]"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              <span>新建文档</span>
            </button>
          )}
          {onInsertMarkdown && (
            <button
              type="button"
              onClick={handleInsertCurrent}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-[12px] font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>插入当前文档</span>
            </button>
          )}
        </div>
      )}
    </dialog>
  );
}
