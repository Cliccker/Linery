import type { ComponentType } from 'react';

export interface EditorContextMenuItem {
  id: string;
  label: string;
  requiresSelection?: boolean;
  onSelect: (selectedText: string) => void;
}

export interface FullHousePlugin {
  id: string;
  name: string;
  description: string;
  version: string;
  defaultEnabled: boolean;
  TopbarButton?: ComponentType;
  RightSidebar?: ComponentType<{ onInsertMarkdown: (md: string) => void }>;
  SettingsSection?: ComponentType;
  OverlayModals?: ComponentType;
  getEditorContextMenuItems?: (ctx: { selectedText: string }) => EditorContextMenuItem[];
}
