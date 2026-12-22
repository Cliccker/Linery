import { AudioLines } from 'lucide-react';
import { api } from '../../lib/tauri';
import type { LineryPlugin } from '../types';
import { TranscribeModal } from './TranscribeModal';
import { TranscribePluginSettings } from './TranscribePluginSettings';
import { formatBytes, useTranscribeStore } from './useTranscribeStore';

function TranscribeTopbarButton() {
  const modalOpen = useTranscribeStore((s) => s.modalOpen);
  const transcribing = useTranscribeStore((s) => s.transcribing);
  const setModalOpen = useTranscribeStore((s) => s.setModalOpen);

  return (
    <button
      type="button"
      onClick={() => setModalOpen(true)}
      title="音视频转文字"
      aria-label="打开音视频转文字"
      className={`flex items-center gap-1 px-2 py-1 rounded-md text-[12px] transition-colors ${
        modalOpen || transcribing
          ? 'text-[var(--accent)] bg-[var(--accent-soft)]'
          : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]'
      }`}
    >
      <AudioLines className={`w-4 h-4 ${transcribing ? 'animate-pulse' : ''}`} />
      <span className="hidden md:inline">{transcribing ? '转写中' : '转文字'}</span>
    </button>
  );
}

export const transcribePlugin: LineryPlugin = {
  id: 'transcribe',
  name: '音视频转文字',
  description:
    '将本地音频或视频转写为带标点的文稿，所有处理均在本机离线完成，按需下载语音识别包即可使用。',
  version: '0.1.0',
  defaultEnabled: false,
  TopbarButton: TranscribeTopbarButton,
  SettingsSection: TranscribePluginSettings,
  OverlayModals: TranscribeModal,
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
    const reclaimed = await api.asrDeleteAssets();
    await useTranscribeStore.getState().refreshStatus();
    return reclaimed > 0
      ? `已清理语音识别包，释放 ${formatBytes(reclaimed)}`
      : '已清理音视频转文字本地数据';
  },
};
