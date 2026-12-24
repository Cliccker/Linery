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

export interface PluginRightSidebarControl {
  label: string;
  shortcut?: string;
  isOpen: boolean;
  toggle: () => void;
}

export interface LineryPlugin {
  id: string;
  name: string;
  description: string;
  version: string;
  defaultEnabled: boolean;
  /** Renders menu items inside the Topbar "插件 ▾" categorical menu when enabled. */
  TopbarMenuItems?: ComponentType<{ onCloseMenu: () => void }>;
  /** Renders a subtle status dot inside the "插件 ▾" trigger when a background task is active. */
  TopbarBusyDot?: ComponentType;
  /** Renders a pure icon toggle at the far-right edge of Topbar for right-sidebar plugins. */
  RightSidebarToggle?: ComponentType;
  /** Optional hook/getter for exposing right-sidebar toggle inside "视图 ▾" menu. */
  useRightSidebarControl?: () => PluginRightSidebarControl;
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
