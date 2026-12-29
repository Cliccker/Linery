import type { ComponentType } from 'react';
import type { InsertMarkdownOptions } from '../components/Editor/types';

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

export type DocumentSaveSource = 'auto' | 'manual' | 'leave' | 'save-as' | 'force';

export interface DocumentLifecyclePayload {
  path: string | null;
  name: string;
  content: string;
  modifiedMs: number | null;
  isDirty: boolean;
}

export interface DocumentSavedPayload {
  path: string;
  name: string;
  content: string;
  modifiedMs: number;
  source: DocumentSaveSource;
}

export interface PluginLeftSidebarTab {
  id: string;
  label: string;
  title?: string;
  HeaderActions?: ComponentType<{ onSaveDocument: () => Promise<boolean> }>;
  Panel: ComponentType<{ onSaveDocument: () => Promise<boolean> }>;
}

export interface EditorCenterOverlayProps {
  onRestoreContent: (content: string) => Promise<boolean>;
  onCreateDocumentWithContent: (title: string, md: string) => void;
}

export interface LineryPlugin {
  id: string;
  name: string;
  description: string;
  version: string;
  defaultEnabled: boolean;
  /** Optional icon component used in the compact plugin directory and detail header. */
  Icon?: ComponentType<{ className?: string }>;
  /** Optional keyboard shortcuts displayed in Settings when the plugin is enabled. */
  shortcuts?: Array<{ keys: string; desc: string }>;
  /** Renders menu items inside the Topbar "插件 ▾" categorical menu when enabled. */
  TopbarMenuItems?: ComponentType<{ onCloseMenu: () => void }>;
  /** Renders a subtle status dot inside the "插件 ▾" trigger when a background task is active. */
  TopbarBusyDot?: ComponentType;
  /** Renders a pure icon toggle at the far-right edge of Topbar for right-sidebar plugins. */
  RightSidebarToggle?: ComponentType;
  /** Optional hook/getter for exposing right-sidebar toggle inside "视图 ▾" menu. */
  useRightSidebarControl?: () => PluginRightSidebarControl;
  RightSidebar?: ComponentType<{ onInsertMarkdown: (md: string) => void }>;
  /** Optional custom tab mounted in the LeftSidebar segmented bar when enabled. */
  leftSidebarTab?: PluginLeftSidebarTab;
  /** Optional inline overlay rendered over the center writing canvas (leaves sidebars interactive). */
  EditorCenterOverlay?: ComponentType<EditorCenterOverlayProps>;
  /** Renders an optional panel or floating overlay anchored to the center writing area. */
  EditorBottomPanel?: ComponentType<{
    onInsertMarkdown: (md: string, opts?: InsertMarkdownOptions) => void;
    getEditorDropRect?: () => DOMRect | null;
  }>;
  /** Renders compact inline controls in the bottom StatusBar when enabled. */
  StatusBarWidgets?: ComponentType;
  /** Renders low-distraction floating widgets on the canvas during Focus Mode when enabled. */
  FocusWidgets?: ComponentType;
  SettingsSection?: ComponentType;
  OverlayModals?: ComponentType<{
    onInsertMarkdown?: (md: string) => void;
    onCreateDocumentWithContent?: (title: string, md: string) => void;
  }>;
  /** Hydrates plugin-owned lightweight settings from app_settings on startup. */
  hydrateSettings?: (settings: Record<string, string>) => void;
  /** Optional first-run resolver when `plugin.<id>.enabled` has not been persisted yet. */
  resolveInitialEnabled?: (settings: Record<string, string>) => Promise<boolean> | boolean;
  /** Optional global keyboard shortcut handler invoked only when the plugin is enabled. */
  handleKeyDown?: (e: KeyboardEvent) => boolean;
  /** Optional hook invoked immediately after the user enables the plugin in Settings. */
  onEnable?: () => void;
  /** Cleanup hook invoked when the user disables the plugin in Settings. */
  onDisable?: () => void;
  /** Optional lifecycle hook invoked when a document is loaded, switched, created, or reloaded. */
  onDocumentLoaded?: (doc: DocumentLifecyclePayload) => void;
  /** Optional lifecycle hook invoked after a document write succeeds. */
  onDocumentSaved?: (doc: DocumentSavedPayload) => void;
  /** Optional lifecycle hook invoked after a file or folder rename succeeds. */
  onEntryRenamed?: (oldPath: string, newPath: string) => void;
  getEditorContextMenuItems?: (ctx: { selectedText: string }) => EditorContextMenuItem[];
  getLocalDataInfo?: () => Promise<PluginLocalDataInfo>;
  clearLocalData?: () => Promise<string | void>;
}
