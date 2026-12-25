import { Suspense, forwardRef, lazy, useImperativeHandle, useRef, useState } from 'react';
import { useAppStore } from '../../stores/useAppStore';
import { getEnabledPlugins } from '../../plugins/registry';
import type { EditorContextMenuItem } from '../../plugins/types';
import type { EditorHandle } from './types';
import { EditorContextMenu } from './EditorContextMenu';
import { TypographyAdjustOverlay } from './TypographyAdjustOverlay';

const WysiwygEditor = lazy(() =>
  import('./WysiwygEditor').then((m) => ({ default: m.WysiwygEditor }))
);
const SourceEditor = lazy(() =>
  import('./SourceEditor').then((m) => ({ default: m.SourceEditor }))
);

export type { EditorHandle };

interface ContextMenuState {
  x: number;
  y: number;
  selectedText: string;
  pluginItems: EditorContextMenuItem[];
}

export const EditorContainer = forwardRef<EditorHandle>(function EditorContainer(_props, ref) {
  const markdown = useAppStore((s) => s.markdown);
  const mode = useAppStore((s) => s.mode);
  const docRevision = useAppStore((s) => s.docRevision);
  const currentFilePath = useAppStore((s) => s.currentFilePath);
  const enabledPlugins = useAppStore((s) => s.enabledPlugins);
  const updateMarkdown = useAppStore((s) => s.updateMarkdown);

  const innerRef = useRef<EditorHandle | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  useImperativeHandle(ref, () => ({
    insertMarkdown: (md: string) => innerRef.current?.insertMarkdown(md),
    scrollToHeading: (text: string, line?: number) =>
      innerRef.current?.scrollToHeading(text, line),
    focus: () => innerRef.current?.focus(),
    getSelectedText: () => innerRef.current?.getSelectedText() ?? '',
  }));

  const docKey = `${docRevision}:${mode}`;

  const handleContextMenu = (e: React.MouseEvent<HTMLElement>) => {
    const selectedText = (innerRef.current?.getSelectedText() ?? '').trim();
    const activePlugins = getEnabledPlugins(enabledPlugins);
    const pluginItems = activePlugins.flatMap((plugin) =>
      plugin.getEditorContextMenuItems
        ? plugin.getEditorContextMenuItems({ selectedText })
        : []
    );

    // Only intercept native context menu when active plugins expose contextual actions
    if (pluginItems.length === 0) return;

    e.preventDefault();
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      selectedText,
      pluginItems,
    });
  };

  return (
    <div className="ln-canvas-shell">
      <main
        onContextMenu={handleContextMenu}
        className="ln-canvas-surface"
      >
        <Suspense fallback={<div className="h-full w-full bg-[var(--bg-canvas)]" />}>
          {mode === 'wysiwyg' ? (
            <WysiwygEditor
              ref={innerRef}
              docKey={docKey}
              initialMarkdown={markdown}
              currentFilePath={currentFilePath}
              onChange={(next) => updateMarkdown(next, true)}
            />
          ) : (
            <SourceEditor
              ref={innerRef}
              docKey={docKey}
              initialMarkdown={markdown}
              onChange={(next) => updateMarkdown(next, true)}
            />
          )}
        </Suspense>

        <TypographyAdjustOverlay />

        {contextMenu && (
          <EditorContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            selectedText={contextMenu.selectedText}
            pluginItems={contextMenu.pluginItems}
            onClose={() => setContextMenu(null)}
          />
        )}
      </main>
    </div>
  );
});
