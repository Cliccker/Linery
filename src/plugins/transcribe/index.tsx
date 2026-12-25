import { lazy } from 'react';
import { AudioLines } from 'lucide-react';
import { api } from '../../lib/tauri';
import type { LineryPlugin } from '../types';
import { formatBytes, useTranscribeStore } from './useTranscribeStore';

const LazyTranscribeModal = lazy(() =>
  import('./TranscribeModal').then((m) => ({ default: m.TranscribeModal }))
);
const LazyTranscribePluginSettings = lazy(() =>
  import('./TranscribePluginSettings').then((m) => ({ default: m.TranscribePluginSettings }))
);

function TranscribeOverlayModalsSlot(props: {
  onInsertMarkdown?: (md: string) => void;
  onCreateDocumentWithContent?: (title: string, md: string) => void;
}) {
  const modalOpen = useTranscribeStore((s) => s.modalOpen);
  const downloading = useTranscribeStore((s) => s.downloading);
  const transcribing = useTranscribeStore((s) => s.transcribing);
  if (!modalOpen && !downloading && !transcribing) return null;
  return <LazyTranscribeModal {...props} />;
}

function TranscribeTopbarMenuItems({ onCloseMenu }: { onCloseMenu: () => void }) {
  const transcribing = useTranscribeStore((s) => s.transcribing);
  const setModalOpen = useTranscribeStore((s) => s.setModalOpen);

  return (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        onCloseMenu();
        setModalOpen(true);
      }}
      className="ln-menu-item"
    >
      <span className="flex items-center gap-2">
        <AudioLines
          className={`w-3.5 h-3.5 ${
            transcribing ? 'text-[var(--accent)] animate-pulse' : 'text-[var(--ink-muted)]'
          }`}
          aria-hidden="true"
        />
        <span>音视频转文字</span>
      </span>
      {transcribing && (
        <span className="ln-badge !text-[var(--accent)] !border-[var(--accent)]/30 !bg-[var(--accent-soft)]">
          转写中…
        </span>
      )}
    </button>
  );
}

function TranscribeBusyDot() {
  const transcribing = useTranscribeStore((s) => s.transcribing);
  const downloading = useTranscribeStore((s) => s.downloading);
  if (!transcribing && !downloading) return null;
  return (
    <span
      title={transcribing ? '音视频转写进行中' : '语音识别包下载中'}
      aria-hidden="true"
      className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse shrink-0"
    />
  );
}

export const transcribePlugin: LineryPlugin = {
  id: 'transcribe',
  name: '音视频转文字',
  description:
    '将本地音频或视频转写为带标点的文稿，所有处理均在本机离线完成，按需下载语音识别包即可使用。',
  version: '0.1.0',
  defaultEnabled: false,
  Icon: AudioLines,
  TopbarMenuItems: TranscribeTopbarMenuItems,
  TopbarBusyDot: TranscribeBusyDot,
  SettingsSection: LazyTranscribePluginSettings,
  OverlayModals: TranscribeOverlayModalsSlot,
  onDisable: () => {
    useTranscribeStore.getState().setModalOpen(false);
    api.asrCancelDownload().catch(() => {});
    api.asrCancelTranscribe().catch(() => {});
  },
  getLocalDataInfo: async () => {
    const status = await api.asrGetStatus();
    if (status.totalBytes <= 0) {
      return { hasData: false, summary: '暂无本地数据', sizeBytes: 0 };
    }
    return {
      hasData: true,
      summary: `语音识别包占用 ${formatBytes(status.totalBytes)}`,
      sizeBytes: status.totalBytes,
    };
  },
  clearLocalData: async () => {
    await Promise.all([
      api.asrCancelDownload().catch(() => {}),
      api.asrCancelTranscribe().catch(() => {}),
    ]);
    const reclaimed = await api.asrDeleteAssets();
    await useTranscribeStore.getState().refreshStatus();
    return reclaimed > 0
      ? `已清理语音识别包，释放 ${formatBytes(reclaimed)}`
      : '已清理音视频转文字本地数据';
  },
};
