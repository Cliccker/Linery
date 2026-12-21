import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { Crepe, CrepeFeature } from '@milkdown/crepe';
import { insert } from '@milkdown/kit/utils';
import { convertFileSrc } from '@tauri-apps/api/core';
import { CREPE_ZH_CN_FEATURE_CONFIGS } from '../../lib/editorLocale';
import '@milkdown/crepe/theme/common/style.css';
import '@milkdown/crepe/theme/frame.css';

export interface EditorHandle {
  insertMarkdown: (md: string) => void;
  scrollToHeading: (text: string, line?: number) => void;
  focus: () => void;
  getSelectedText: () => string;
}

interface WysiwygEditorProps {
  initialMarkdown: string;
  docKey: string;
  currentFilePath: string | null;
  onChange: (markdown: string) => void;
}

function resolveRelativeAsset(url: string, currentFilePath: string | null): string {
  if (!url) return url;
  if (/^(https?:|data:|blob:|asset:|http:\/\/asset\.localhost)/i.test(url)) {
    return url;
  }
  if (!currentFilePath) return url;
  const normalizedFile = currentFilePath.replace(/\\/g, '/');
  const lastSlash = normalizedFile.lastIndexOf('/');
  if (lastSlash < 0) return url;
  const baseDir = normalizedFile.slice(0, lastSlash);
  const cleanRel = url.replace(/^\.\//, '');
  const fullPath = `${baseDir}/${cleanRel}`;
  try {
    return convertFileSrc(fullPath);
  } catch {
    return url;
  }
}

export const WysiwygEditor = forwardRef<EditorHandle, WysiwygEditorProps>(
  function WysiwygEditor({ initialMarkdown, docKey, currentFilePath, onChange }, ref) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const crepeRef = useRef<Crepe | null>(null);
    const onChangeRef = useRef(onChange);
    const filePathRef = useRef(currentFilePath);
    const isComposingRef = useRef(false);
    const pendingMarkdownRef = useRef<string | null>(null);

    onChangeRef.current = onChange;
    filePathRef.current = currentFilePath;

    useEffect(() => {
      const root = containerRef.current;
      if (!root) return;

      let disposed = false;
      let instance: Crepe | null = null;

      const onCompStart = () => {
        isComposingRef.current = true;
      };
      const onCompEnd = () => {
        isComposingRef.current = false;
        if (pendingMarkdownRef.current !== null) {
          const md = pendingMarkdownRef.current;
          pendingMarkdownRef.current = null;
          onChangeRef.current(md);
        }
      };

      root.addEventListener('compositionstart', onCompStart, true);
      root.addEventListener('compositionend', onCompEnd, true);

      const crepe = new Crepe({
        root,
        defaultValue: initialMarkdown,
        features: {
          [CrepeFeature.CodeMirror]: true,
          [CrepeFeature.ListItem]: true,
          [CrepeFeature.LinkTooltip]: true,
          [CrepeFeature.ImageBlock]: true,
          [CrepeFeature.BlockEdit]: true,
          [CrepeFeature.Placeholder]: true,
          [CrepeFeature.Toolbar]: true,
          [CrepeFeature.Table]: true,
          [CrepeFeature.Latex]: true,
          [CrepeFeature.Cursor]: true,
        },
        featureConfigs: {
          ...CREPE_ZH_CN_FEATURE_CONFIGS,
          [CrepeFeature.ImageBlock]: {
            ...CREPE_ZH_CN_FEATURE_CONFIGS[CrepeFeature.ImageBlock],
            proxyDomURL: (url: string) => resolveRelativeAsset(url, filePathRef.current),
          },
        },
      });

      crepe.on((listener) => {
        listener.markdownUpdated((_ctx, markdown, prevMarkdown) => {
          if (disposed || markdown === prevMarkdown) return;
          if (isComposingRef.current) {
            pendingMarkdownRef.current = markdown;
          } else {
            onChangeRef.current(markdown);
          }
        });
      });

      crepe.create().then(() => {
        if (disposed) {
          crepe.destroy();
        } else {
          instance = crepe;
          crepeRef.current = crepe;
        }
      });

      return () => {
        disposed = true;
        crepeRef.current = null;
        root.removeEventListener('compositionstart', onCompStart, true);
        root.removeEventListener('compositionend', onCompEnd, true);
        if (instance) {
          instance.destroy();
        } else {
          crepe.destroy().catch(() => {});
        }
        root.innerHTML = '';
      };
      // Recreate cleanly when switching document or returning from source mode
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [docKey]);

    useImperativeHandle(ref, () => ({
      insertMarkdown: (md: string) => {
        const crepe = crepeRef.current;
        if (!crepe) return;
        try {
          crepe.editor.action(insert(md));
          const updated = crepe.getMarkdown();
          onChangeRef.current(updated);
        } catch {
          // Fallback: append if selection is unavailable
          const next = `${crepe.getMarkdown().trimEnd()}\n\n${md}\n`;
          onChangeRef.current(next);
        }
      },
      scrollToHeading: (text: string) => {
        const root = containerRef.current;
        if (!root) return;
        const headings = root.querySelectorAll('h1, h2, h3, h4');
        const target = Array.from(headings).find(
          (h) => (h.textContent || '').trim() === text.trim()
        );
        if (target) {
          target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      },
      focus: () => {
        const pm = containerRef.current?.querySelector<HTMLElement>('.ProseMirror');
        pm?.focus();
      },
      getSelectedText: () => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed) return '';
        return sel.toString();
      },
    }));

    return (
      <div
        ref={containerRef}
        className="ln-wysiwyg-host ln-scroll h-full w-full overflow-y-auto"
      />
    );
  }
);
