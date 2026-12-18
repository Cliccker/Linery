import { forwardRef, useImperativeHandle, useRef } from 'react';
import { useAppStore } from '../../stores/useAppStore';
import { WysiwygEditor, type EditorHandle } from './WysiwygEditor';
import { SourceEditor } from './SourceEditor';

export type { EditorHandle };

export const EditorContainer = forwardRef<EditorHandle>(function EditorContainer(_props, ref) {
  const markdown = useAppStore((s) => s.markdown);
  const mode = useAppStore((s) => s.mode);
  const docRevision = useAppStore((s) => s.docRevision);
  const currentFilePath = useAppStore((s) => s.currentFilePath);
  const updateMarkdown = useAppStore((s) => s.updateMarkdown);

  const innerRef = useRef<EditorHandle | null>(null);

  useImperativeHandle(ref, () => ({
    insertMarkdown: (md: string) => innerRef.current?.insertMarkdown(md),
    scrollToHeading: (text: string, line?: number) =>
      innerRef.current?.scrollToHeading(text, line),
    focus: () => innerRef.current?.focus(),
  }));

  const docKey = `${docRevision}:${mode}`;

  return (
    <main className="relative flex-1 min-w-0 h-full overflow-hidden bg-[var(--bg-canvas)]">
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
    </main>
  );
});
