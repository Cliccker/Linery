import type { ComponentType } from 'react';

export interface EditorContextMenuItem {
  id: string;
  label: string;
  requiresSelection?: boolean;
  onSelect: (selectedText: string) => void;
}

export interface PluginLocalDataInfo {
  hasData: boolean;
  summary: string;
  sizeBytes?: number;
}

export interface LineryPlugin {
  id: string;
  name: string;
  description: string;
  version: string;
  defaultEnabled: boolean;
  TopbarButton?: ComponentType;
  RightSidebar?: ComponentType<{ onInsertMarkdown: (md: string) => void }>;
  SettingsSection?: ComponentType;
  OverlayModals?: ComponentType<{
    onInsertMarkdown?: (md: string) => void;
    onCreateDocumentWithContent?: (title: string, md: string) => void;
  }>;
  getEditorContextMenuItems?: (ctx: { selectedText: string }) => EditorContextMenuItem[];
  getLocalDataInfo?: () => Promise<PluginLocalDataInfo>;
  clearLocalData?: () => Promise<string | void>;
}
