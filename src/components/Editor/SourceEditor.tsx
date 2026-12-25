import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import {
  EditorView,
  highlightActiveLine,
  keymap,
  placeholder as cmPlaceholder,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { search, searchKeymap } from '@codemirror/search';
import { tags } from '@lezer/highlight';
import { CODEMIRROR_ZH_CN_PHRASES } from '../../lib/editorLocale';
import type { EditorHandle } from './WysiwygEditor';

interface SourceEditorProps {
  initialMarkdown: string;
  docKey: string;
  onChange: (markdown: string) => void;
}

const paperInkHighlight = HighlightStyle.define([
  { tag: tags.heading1, fontSize: '1.45em', fontWeight: '650', color: 'var(--ink-primary)' },
  { tag: tags.heading2, fontSize: '1.25em', fontWeight: '620', color: 'var(--ink-primary)' },
  { tag: tags.heading3, fontSize: '1.12em', fontWeight: '600', color: 'var(--ink-primary)' },
  { tag: tags.heading4, fontWeight: '600', color: 'var(--ink-secondary)' },
  { tag: tags.processingInstruction, color: 'var(--ink-muted)' },
  { tag: tags.punctuation, color: 'var(--ink-muted)' },
  { tag: tags.strong, fontWeight: '650', color: 'var(--ink-primary)' },
  { tag: tags.emphasis, fontStyle: 'italic', color: 'var(--ink-primary)' },
  { tag: tags.strikethrough, textDecoration: 'line-through', color: 'var(--ink-muted)' },
  { tag: tags.quote, color: 'var(--ink-secondary)', fontStyle: 'italic' },
  { tag: tags.link, color: 'var(--accent)', textDecoration: 'underline' },
  { tag: tags.url, color: 'var(--ink-secondary)' },
  { tag: tags.monospace, color: 'var(--accent)' },
  { tag: tags.comment, color: 'var(--ink-muted)' },
  { tag: tags.keyword, color: 'var(--accent)' },
  { tag: tags.string, color: 'var(--sage)' },
]);

export const SourceEditor = forwardRef<EditorHandle, SourceEditorProps>(
  function SourceEditor({ initialMarkdown, docKey, onChange }, ref) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const onChangeRef = useRef(onChange);
    const isComposingRef = useRef(false);
    const pendingMarkdownRef = useRef<string | null>(null);
    onChangeRef.current = onChange;

    useEffect(() => {
      const parent = hostRef.current;
      if (!parent) return;

      isComposingRef.current = false;
      pendingMarkdownRef.current = null;

      const onCompStart = () => {
        isComposingRef.current = true;
      };
      const onCompEnd = () => {
        isComposingRef.current = false;
        if (pendingMarkdownRef.current !== null) {
          const md = viewRef.current?.state.doc.toString() ?? pendingMarkdownRef.current;
          pendingMarkdownRef.current = null;
          onChangeRef.current(md);
        }
      };

      parent.addEventListener('compositionstart', onCompStart, true);
      parent.addEventListener('compositionend', onCompEnd, true);

      const state = EditorState.create({
        doc: initialMarkdown,
        extensions: [
          EditorState.phrases.of(CODEMIRROR_ZH_CN_PHRASES),
          history(),
          search({ top: true }),
          highlightActiveLine(),
          EditorView.lineWrapping,
          cmPlaceholder('输入 Markdown 源码…'),
          markdown({ base: markdownLanguage, codeLanguages: languages }),
          syntaxHighlighting(paperInkHighlight),
          keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const nextDoc = update.state.doc.toString();
              if (isComposingRef.current || update.view.composing) {
                pendingMarkdownRef.current = nextDoc;
              } else {
                pendingMarkdownRef.current = null;
                onChangeRef.current(nextDoc);
              }
            }
          }),
        ],
      });

      const view = new EditorView({ state, parent });
      viewRef.current = view;

      return () => {
        parent.removeEventListener('compositionstart', onCompStart, true);
        parent.removeEventListener('compositionend', onCompEnd, true);
        isComposingRef.current = false;
        pendingMarkdownRef.current = null;
        view.destroy();
        viewRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [docKey]);

    useImperativeHandle(ref, () => ({
      insertMarkdown: (md: string) => {
        const view = viewRef.current;
        if (!view) return;
        const { from, to } = view.state.selection.main;
        view.dispatch({
          changes: { from, to, insert: md },
          selection: { anchor: from + md.length },
          scrollIntoView: true,
        });
        view.focus();
      },
      scrollToHeading: (_text: string, line?: number) => {
        const view = viewRef.current;
        if (!view || !line) return;
        const clamped = Math.min(Math.max(1, line), view.state.doc.lines);
        const lineInfo = view.state.doc.line(clamped);
        view.dispatch({
          selection: { anchor: lineInfo.from },
          effects: EditorView.scrollIntoView(lineInfo.from, { y: 'center' }),
        });
        view.focus();
      },
      focus: () => {
        viewRef.current?.focus();
      },
      getSelectedText: () => {
        const view = viewRef.current;
        if (!view) return '';
        const { from, to } = view.state.selection.main;
        if (from === to) return '';
        return view.state.sliceDoc(from, to);
      },
    }));

    return <div ref={hostRef} className="ln-source-host h-full w-full overflow-hidden" />;
  }
);
