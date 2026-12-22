import { AudioLines } from 'lucide-react';
import type { LineryPlugin } from '../types';
import { TranscribeModal } from './TranscribeModal';
import { TranscribePluginSettings } from './TranscribePluginSettings';
import { useTranscribeStore } from './useTranscribeStore';

function TranscribeTopbarButton() {
  const modalOpen = useTranscribeStore((s) => s.modalOpen);
  const transcribing = useTranscribeStore((s) => s.transcribing);
  const setModalOpen = useTranscribeStore((s) => s.setModalOpen);

  return (
    <button
      type="button"
      onClick={() => setModalOpen(true)}
      title="音视频转文字（本地离线）"
      aria-label="打开音视频转文字"
      className={`flex items-center gap-1 px-2 py-1 rounded-md text-[12px] transition-colors ${
        modalOpen || transcribing
          ? 'text-[var(--accent)] bg-[var(--accent-soft)]'
          : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]'
      }`}
    >
      <AudioLines className={`w-4 h-4 ${transcribing ? 'animate-pulse' : ''}`} />
      <span className="hidden md:inline">{transcribing ? '转写中' : '转写'}</span>
    </button>
  );
}

export const transcribePlugin: LineryPlugin = {
  id: 'transcribe',
  name: '音视频转文字',
  description:
    '纯本地离线将整段音频或视频转写为带标点 Markdown 文稿：按需从国内镜像下载 SenseVoice-Small (int8) 与 Silero VAD，无需 API 与外部依赖。',
  version: '0.1.0',
  defaultEnabled: false,
  TopbarButton: TranscribeTopbarButton,
  SettingsSection: TranscribePluginSettings,
  OverlayModals: TranscribeModal,
};
