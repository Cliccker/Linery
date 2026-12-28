import { lazy } from 'react';
import { Check, MessageSquareText } from 'lucide-react';
import { IconButton } from '../../components/ui';
import type { InsertMarkdownOptions } from '../../components/Editor/types';
import type { LineryPlugin } from '../types';
import { useDialogueStore } from './useDialogueStore';

const LazyDialogueFloatingBox = lazy(() =>
  import('./DialogueFloatingBox').then((m) => ({ default: m.DialogueFloatingBox }))
);
const LazyDialoguePluginSettings = lazy(() =>
  import('./DialoguePluginSettings').then((m) => ({
    default: m.DialoguePluginSettings,
  }))
);

function DialogueOverlaySlot(props: {
  onInsertMarkdown: (md: string, opts?: InsertMarkdownOptions) => void;
  getEditorDropRect?: () => DOMRect | null;
}) {
  const open = useDialogueStore((s) => s.open);
  if (!open) return null;
  return <LazyDialogueFloatingBox {...props} />;
}

function DialogueTopbarMenuItems({ onCloseMenu }: { onCloseMenu: () => void }) {
  const open = useDialogueStore((s) => s.open);
  const toggleBox = useDialogueStore((s) => s.toggleBox);

  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={open}
      onClick={() => {
        onCloseMenu();
        toggleBox();
      }}
      className="ln-menu-item"
    >
      <span className="flex items-center gap-2">
        <MessageSquareText
          className="w-3.5 h-3.5 text-[var(--ink-muted)]"
          aria-hidden="true"
        />
        <span>切换对话输入框</span>
      </span>
      <span className="flex items-center gap-1.5">
        {open && (
          <Check className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
        )}
        <span className="text-[11px] text-[var(--ink-secondary)] font-mono">
          Ctrl+⇧+D
        </span>
      </span>
    </button>
  );
}

function DialogueStatusBarWidget() {
  const open = useDialogueStore((s) => s.open);
  const toggleBox = useDialogueStore((s) => s.toggleBox);

  return (
    <IconButton
      onClick={toggleBox}
      tone={open ? 'active' : 'neutral'}
      aria-pressed={open}
      title="切换对话输入框 (Ctrl+Shift+D)"
      aria-label="切换对话输入框"
      className="px-1.5 py-0.5 text-[11.5px] rounded-md gap-1"
    >
      <MessageSquareText className="w-3 h-3" aria-hidden="true" />
      <span>对话输入</span>
    </IconButton>
  );
}

export const dialoguePlugin: LineryPlugin = {
  id: 'dialogue',
  name: '对话输入',
  description:
    '提供可自由拖动与缩放的悬浮对话框，像聊天一样一句句直接发送进正文，与右侧 flomo 卡片互不干扰。',
  version: '0.1.0',
  defaultEnabled: false,
  Icon: MessageSquareText,
  shortcuts: [{ keys: 'Ctrl / Cmd + Shift + D', desc: '切换对话输入框' }],
  TopbarMenuItems: DialogueTopbarMenuItems,
  EditorBottomPanel: DialogueOverlaySlot,
  StatusBarWidgets: DialogueStatusBarWidget,
  SettingsSection: LazyDialoguePluginSettings,
  hydrateSettings: (settings) => {
    useDialogueStore.getState().hydrateFromSettings(settings);
  },
  handleKeyDown: (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.shiftKey && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      useDialogueStore.getState().toggleBox();
      return true;
    }
    return false;
  },
  onDisable: () => {
    useDialogueStore.getState().closeBox();
  },
};
