import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { Crepe, CrepeFeature } from '@milkdown/crepe';
import { editorViewCtx, parserCtx } from '@milkdown/kit/core';
import { Slice } from '@milkdown/kit/prose/model';
import { TextSelection } from '@milkdown/kit/prose/state';
import { replaceAll } from '@milkdown/kit/utils';
import { convertFileSrc } from '@tauri-apps/api/core';
import { CREPE_ZH_CN_FEATURE_CONFIGS } from '../../lib/editorLocale';
import {
  animateTypewriterReveal,
  prefersReducedMotion,
} from '../../lib/revealAnimation';
import { api } from '../../lib/tauri';
import {
  decodeMissingImageSentinel,
  encodeMissingImageSentinel,
  extractLocalImageSources,
  getImageFallbackCopy,
  isExternalImageUrl,
  normalizeFallbackReason,
  type ImageFallbackReason,
} from '../../lib/imageAssets';
import type { ResolvedLocalAsset } from '../../types';
import '@milkdown/crepe/theme/common/style.css';
import '@milkdown/crepe/theme/frame.css';
import type { EditorHandle } from './types';

export type { EditorHandle };

interface WysiwygEditorProps {
  initialMarkdown: string;
  docKey: string;
  currentFilePath: string | null;
  onChange: (markdown: string) => void;
}

interface MissingImageMeta {
  rawSrc: string;
  reason: ImageFallbackReason;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function createImageOffSvg(size: number): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const paths = [
    'M2 2l20 20',
    'M10.41 10.41a2 2 0 1 1-2.83-2.83',
    'M13.5 13.5 6 21',
    'M18 12l3 3',
    'M3.59 3.59A1.99 1.99 0 0 0 3 5v14a2 2 0 0 0 2 2h14c.55 0 1.052-.22 1.41-.59',
    'M21 15V5a2 2 0 0 0-2-2H9',
  ];
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}

function buildFallbackCard(
  meta: MissingImageMeta,
  alt: string,
  onRetry: () => void
): HTMLDivElement {
  const copy = getImageFallbackCopy({
    reason: meta.reason,
    alt,
    rawSrc: meta.rawSrc,
  });

  const card = document.createElement('div');
  card.className = 'ln-image-fallback';
  card.setAttribute('contenteditable', 'false');
  card.setAttribute('role', 'group');
  card.setAttribute(
    'aria-label',
    copy.altLabel ? `${copy.title}：${copy.altLabel}` : copy.title
  );

  const iconBox = document.createElement('div');
  iconBox.className = 'ln-image-fallback-icon';
  iconBox.setAttribute('aria-hidden', 'true');
  iconBox.appendChild(createImageOffSvg(18));
  card.appendChild(iconBox);

  const body = document.createElement('div');
  body.className = 'ln-image-fallback-body';

  const header = document.createElement('div');
  header.className = 'ln-image-fallback-header';

  const titleEl = document.createElement('span');
  titleEl.className = 'ln-image-fallback-title';
  titleEl.textContent = copy.title;
  header.appendChild(titleEl);

  if (copy.altLabel) {
    const altEl = document.createElement('span');
    altEl.className = 'ln-image-fallback-alt';
    altEl.textContent = copy.altLabel;
    altEl.setAttribute('title', copy.altLabel);
    header.appendChild(altEl);
  }
  body.appendChild(header);

  const detailEl = document.createElement('p');
  detailEl.className = 'ln-image-fallback-detail';
  detailEl.textContent = copy.detail;
  body.appendChild(detailEl);

  const footer = document.createElement('div');
  footer.className = 'ln-image-fallback-footer';

  if (copy.displayPath) {
    const pathEl = document.createElement('code');
    pathEl.className = 'ln-image-fallback-path';
    pathEl.textContent = copy.displayPath;
    pathEl.setAttribute('title', copy.displayPath);
    footer.appendChild(pathEl);
  }

  const retryBtn = document.createElement('button');
  retryBtn.type = 'button';
  retryBtn.className = 'ln-image-fallback-retry';
  retryBtn.textContent = '重新加载';
  const stopProseMirror = (e: Event) => {
    e.stopPropagation();
  };
  retryBtn.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    e.preventDefault();
  });
  retryBtn.addEventListener('mousedown', stopProseMirror);
  retryBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();
    onRetry();
  });
  footer.appendChild(retryBtn);

  body.appendChild(footer);
  card.appendChild(body);
  return card;
}

function buildInlineFallbackChip(
  meta: MissingImageMeta,
  alt: string
): HTMLSpanElement {
  const copy = getImageFallbackCopy({
    reason: meta.reason,
    alt,
    rawSrc: meta.rawSrc,
  });

  const chip = document.createElement('span');
  chip.className = 'ln-inline-image-fallback';
  chip.setAttribute('contenteditable', 'false');
  chip.setAttribute('role', 'img');
  const label = copy.altLabel ? `${copy.title}：${copy.altLabel}` : copy.title;
  chip.setAttribute('aria-label', label);
  chip.setAttribute(
    'title',
    copy.displayPath ? `${copy.detail}（${copy.displayPath}）` : copy.detail
  );

  chip.appendChild(createImageOffSvg(13));
  const text = document.createElement('span');
  text.className = 'ln-inline-image-fallback-text';
  text.textContent = label;
  chip.appendChild(text);
  return chip;
}

function appendCacheBust(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.searchParams.set('_ln_retry', String(Date.now()));
    return parsed.toString();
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
    const hasUserCursorRef = useRef(false);

    const resolvedCacheRef = useRef<Map<string, ResolvedLocalAsset>>(new Map());
    const missingTokenMapRef = useRef<Map<string, MissingImageMeta>>(new Map());
    const assetUrlToRawSrcRef = useRef<Map<string, string>>(new Map());
    const imageMetaMapRef = useRef<WeakMap<HTMLImageElement, MissingImageMeta>>(new WeakMap());
    const tokenSeqRef = useRef(0);
    const retryImageRef = useRef<((img: HTMLImageElement, meta: MissingImageMeta) => Promise<void>) | null>(null);

    onChangeRef.current = onChange;
    filePathRef.current = currentFilePath;

    useEffect(() => {
      const root = containerRef.current;
      if (!root) return;

      let disposed = false;
      let instance: Crepe | null = null;
      let crepe: Crepe | null = null;

      resolvedCacheRef.current = new Map();
      missingTokenMapRef.current = new Map();
      assetUrlToRawSrcRef.current = new Map();
      imageMetaMapRef.current = new WeakMap();
      hasUserCursorRef.current = false;

      const registerMissingToken = (rawSrc: string, reason: ImageFallbackReason): string => {
        const tokenId = `m${++tokenSeqRef.current}`;
        missingTokenMapRef.current.set(tokenId, { rawSrc, reason });
        return encodeMissingImageSentinel(tokenId);
      };

      const toProxiedUrl = (rawUrl: string, resolved: ResolvedLocalAsset): string => {
        if (resolved.exists && resolved.resolvedPath) {
          try {
            const assetUrl = convertFileSrc(resolved.resolvedPath);
            assetUrlToRawSrcRef.current.set(assetUrl, rawUrl);
            return assetUrl;
          } catch {
            return registerMissingToken(rawUrl, 'load_error');
          }
        }
        return registerMissingToken(
          rawUrl,
          normalizeFallbackReason(resolved.reason, rawUrl)
        );
      };

      const clearImageFallback = (img: HTMLImageElement) => {
        const blockWrapper = img.closest<HTMLElement>('.image-wrapper');
        if (blockWrapper) {
          blockWrapper.removeAttribute('data-ln-image-error');
          blockWrapper.querySelector('.ln-image-fallback')?.remove();
        }
        const inlineWrapper = img.closest<HTMLElement>('.milkdown-image-inline');
        if (inlineWrapper) {
          inlineWrapper.removeAttribute('data-ln-image-error');
          inlineWrapper.querySelector('.ln-inline-image-fallback')?.remove();
        }
        imageMetaMapRef.current.delete(img);
      };

      const retryImage = async (img: HTMLImageElement, meta: MissingImageMeta) => {
        if (disposed || !img.isConnected) return;

        if (!isExternalImageUrl(meta.rawSrc)) {
          try {
            const [resolved] = await api.resolveLocalImages(filePathRef.current, [meta.rawSrc]);
            if (disposed || !img.isConnected) return;
            if (resolved) {
              resolvedCacheRef.current.set(meta.rawSrc, resolved);
              if (resolved.exists && resolved.resolvedPath) {
                const assetUrl = convertFileSrc(resolved.resolvedPath);
                assetUrlToRawSrcRef.current.set(assetUrl, meta.rawSrc);
                clearImageFallback(img);
                img.src = assetUrl;
                return;
              }
              const nextReason = normalizeFallbackReason(resolved.reason, meta.rawSrc);
              const nextMeta: MissingImageMeta = { rawSrc: meta.rawSrc, reason: nextReason };
              applyImageFallback(img, nextMeta);
              return;
            }
          } catch {
            // Keep existing fallback when IPC is unavailable
          }
          return;
        }

        if (/^https?:/i.test(meta.rawSrc)) {
          clearImageFallback(img);
          const retryUrl = appendCacheBust(meta.rawSrc);
          assetUrlToRawSrcRef.current.set(retryUrl, meta.rawSrc);
          img.src = retryUrl;
        }
      };

      retryImageRef.current = retryImage;

      const applyImageFallback = (img: HTMLImageElement, meta: MissingImageMeta) => {
        imageMetaMapRef.current.set(img, meta);
        img.style.removeProperty('height');
        delete img.dataset.origin;
        delete img.dataset.height;

        const alt = img.getAttribute('alt') || '';
        const blockWrapper = img.closest<HTMLElement>('.image-wrapper');
        if (blockWrapper) {
          blockWrapper.setAttribute('data-ln-image-error', 'true');
          blockWrapper.querySelector('.ln-image-fallback')?.remove();
          const card = buildFallbackCard(meta, alt, () => {
            retryImage(img, meta);
          });
          blockWrapper.appendChild(card);
          return;
        }

        const inlineWrapper = img.closest<HTMLElement>('.milkdown-image-inline');
        if (inlineWrapper) {
          inlineWrapper.setAttribute('data-ln-image-error', 'true');
          inlineWrapper.querySelector('.ln-inline-image-fallback')?.remove();
          inlineWrapper.appendChild(buildInlineFallbackChip(meta, alt));
        }
      };

      const syncImageElement = (img: HTMLImageElement, forceError = false) => {
        if (disposed || !img.isConnected) return;
        const srcAttr = img.getAttribute('src') || '';
        const tokenId = decodeMissingImageSentinel(srcAttr);
        if (tokenId) {
          const meta = missingTokenMapRef.current.get(tokenId) ?? {
            rawSrc: '',
            reason: 'missing' as ImageFallbackReason,
          };
          applyImageFallback(img, meta);
          return;
        }

        if (forceError || (img.complete && srcAttr.length > 0 && img.naturalWidth === 0)) {
          const rawSrc =
            assetUrlToRawSrcRef.current.get(img.src) ??
            assetUrlToRawSrcRef.current.get(srcAttr) ??
            srcAttr;
          const reason: ImageFallbackReason = /^https?:/i.test(rawSrc.trim())
            ? 'remote_error'
            : 'load_error';
          applyImageFallback(img, { rawSrc, reason });
          return;
        }

        if (img.complete && img.naturalWidth > 0) {
          clearImageFallback(img);
        }
      };

      const onCaptureImageLoad = (e: Event) => {
        if (e.target instanceof HTMLImageElement) {
          syncImageElement(e.target, false);
        }
      };

      const onCaptureImageError = (e: Event) => {
        if (e.target instanceof HTMLImageElement) {
          syncImageElement(e.target, true);
        }
      };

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

      const onMarkUserCursor = () => {
        hasUserCursorRef.current = true;
      };

      root.addEventListener('compositionstart', onCompStart, true);
      root.addEventListener('compositionend', onCompEnd, true);
      root.addEventListener('load', onCaptureImageLoad, true);
      root.addEventListener('error', onCaptureImageError, true);
      root.addEventListener('pointerdown', onMarkUserCursor, true);
      root.addEventListener('keydown', onMarkUserCursor, true);

      const proxyDomURL = (url: string): string | Promise<string> => {
        if (!url) return url;
        if (isExternalImageUrl(url)) {
          return url;
        }

        const cached = resolvedCacheRef.current.get(url);
        if (cached) {
          return toProxiedUrl(url, cached);
        }

        return api
          .resolveLocalImages(filePathRef.current, [url])
          .then((list) => {
            const resolved = list[0] ?? {
              rawSrc: url,
              exists: false,
              resolvedPath: null,
              reason: 'missing',
            };
            resolvedCacheRef.current.set(url, resolved);
            return toProxiedUrl(url, resolved);
          })
          .catch(() => registerMissingToken(url, 'missing'));
      };

      const init = async () => {
        // Batch-verify local image references BEFORE Crepe mounts so missing files
        // never fire doomed requests against Tauri's asset protocol.
        const localSources = extractLocalImageSources(initialMarkdown);
        if (localSources.length > 0) {
          try {
            const resolvedList = await api.resolveLocalImages(
              filePathRef.current,
              localSources
            );
            if (disposed) return;
            for (const item of resolvedList) {
              resolvedCacheRef.current.set(item.rawSrc, item);
            }
          } catch {
            // Outside Tauri webview (e.g., browser preview) - keep graceful error handling
          }
        }
        if (disposed) return;

        const nextCrepe = new Crepe({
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
              proxyDomURL,
              onImageLoadError: (event: Event) => {
                if (event.target instanceof HTMLImageElement) {
                  syncImageElement(event.target, true);
                }
              },
            },
          },
        });
        crepe = nextCrepe;

        nextCrepe.on((listener) => {
          listener.markdownUpdated((_ctx, markdown, prevMarkdown) => {
            if (disposed || markdown === prevMarkdown) return;
            if (isComposingRef.current) {
              pendingMarkdownRef.current = markdown;
            } else {
              onChangeRef.current(markdown);
            }
          });
        });

        await nextCrepe.create();
        if (disposed) {
          nextCrepe.destroy().catch(() => {});
          return;
        }
        instance = nextCrepe;
        crepeRef.current = nextCrepe;

        // Sweep any images that resolved synchronously during mount
        root.querySelectorAll('img').forEach((img) => syncImageElement(img, false));
      };

      init().catch(() => {});

      return () => {
        disposed = true;
        crepeRef.current = null;
        retryImageRef.current = null;
        root.removeEventListener('compositionstart', onCompStart, true);
        root.removeEventListener('compositionend', onCompEnd, true);
        root.removeEventListener('load', onCaptureImageLoad, true);
        root.removeEventListener('error', onCaptureImageError, true);
        root.removeEventListener('pointerdown', onMarkUserCursor, true);
        root.removeEventListener('keydown', onMarkUserCursor, true);
        if (instance) {
          instance.destroy();
        } else if (crepe) {
          crepe.destroy().catch(() => {});
        }
        root.innerHTML = '';
      };
      // Recreate cleanly when switching document or returning from source mode
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [docKey]);

    // When an untitled draft is saved to disk (currentFilePath becomes available),
    // automatically re-resolve relative images that were waiting for a document directory.
    useEffect(() => {
      const root = containerRef.current;
      const retry = retryImageRef.current;
      if (!currentFilePath || !root || !retry) return;

      const erroredImages = root.querySelectorAll<HTMLImageElement>(
        '.image-wrapper[data-ln-image-error="true"] img, .milkdown-image-inline[data-ln-image-error="true"] img'
      );
      erroredImages.forEach((img) => {
        const meta = imageMetaMapRef.current.get(img);
        if (meta && meta.reason === 'unsaved_document') {
          retry(img, meta);
        }
      });
    }, [currentFilePath]);

    useImperativeHandle(ref, () => ({
      insertMarkdown: (md: string, opts) => {
        const crepe = crepeRef.current;
        if (!crepe) return;
        const trimmed = md.trim();
        if (!trimmed) return;

        try {
          crepe.editor.action((ctx) => {
            const view = ctx.get(editorViewCtx);
            const parser = ctx.get(parserCtx);
            const parsed = parser(trimmed);
            if (!parsed || parsed.content.size === 0) return;

            const { state } = view;
            const { doc, selection } = state;
            const useCursor = hasUserCursorRef.current || view.hasFocus();

            let tr = state.tr;
            let revealStartPos = 0;
            let revealEndPos = 0;

            if (!useCursor) {
              // No active cursor in the article: append cleanly to the end of the document
              const lastChild = doc.lastChild;
              const isTrailingEmptyPara =
                lastChild !== null &&
                lastChild.type.name === 'paragraph' &&
                lastChild.content.size === 0;
              if (isTrailingEmptyPara) {
                revealStartPos = doc.content.size - lastChild.nodeSize;
                tr = tr.replaceWith(revealStartPos, doc.content.size, parsed.content);
              } else {
                revealStartPos = doc.content.size;
                tr = tr.insert(revealStartPos, parsed.content);
              }
              revealEndPos = tr.doc.content.size;
              const endSelection = TextSelection.near(
                tr.doc.resolve(tr.doc.content.size),
                -1
              );
              tr = tr.setSelection(endSelection);
              if (!opts?.scrollToInserted) {
                tr = tr.scrollIntoView();
              }
            } else {
              // Insert cleanly at/after the current cursor position
              const { $from, empty } = selection;
              const isEmptyTextblock =
                empty &&
                $from.parent.type.name === 'paragraph' &&
                $from.parent.content.size === 0 &&
                $from.depth > 0;
              if (isEmptyTextblock) {
                revealStartPos = $from.before();
                tr = tr.replaceWith(revealStartPos, $from.after(), parsed.content);
                revealEndPos = Math.min(
                  tr.doc.content.size,
                  revealStartPos + parsed.content.size
                );
                tr = tr.setSelection(
                  TextSelection.near(tr.doc.resolve(revealEndPos), -1)
                );
                if (!opts?.scrollToInserted) {
                  tr = tr.scrollIntoView();
                }
              } else if (
                empty &&
                $from.depth === 1 &&
                $from.parent.isTextblock &&
                $from.parentOffset === $from.parent.content.size
              ) {
                revealStartPos = $from.after(1);
                tr = tr.insert(revealStartPos, parsed.content);
                revealEndPos = Math.min(
                  tr.doc.content.size,
                  revealStartPos + parsed.content.size
                );
                tr = tr.setSelection(
                  TextSelection.near(tr.doc.resolve(revealEndPos), -1)
                );
                if (!opts?.scrollToInserted) {
                  tr = tr.scrollIntoView();
                }
              } else {
                revealStartPos = selection.from;
                tr = tr.replaceSelection(new Slice(parsed.content, 0, 0));
                revealEndPos = tr.selection.to;
                if (!opts?.scrollToInserted) {
                  tr = tr.scrollIntoView();
                }
              }
            }

            view.dispatch(tr);
            hasUserCursorRef.current = true;

            if (opts?.scrollToInserted || opts?.animateReveal) {
              const targetElements: HTMLElement[] = [];
              const seen = new Set<HTMLElement>();
              const collectBlockAt = (pos: number) => {
                const clamped = Math.max(0, Math.min(pos, view.state.doc.content.size));
                const direct = view.nodeDOM(clamped);
                let el: HTMLElement | null =
                  direct instanceof HTMLElement ? direct : null;
                if (!el) {
                  try {
                    const domPos = view.domAtPos(Math.min(clamped + 1, view.state.doc.content.size));
                    const node = domPos.node;
                    el =
                      node instanceof HTMLElement
                        ? node
                        : node.parentElement;
                  } catch {
                    el = null;
                  }
                }
                while (el && el.parentElement && el.parentElement !== view.dom) {
                  el = el.parentElement;
                }
                if (el && el !== view.dom && !seen.has(el)) {
                  seen.add(el);
                  targetElements.push(el);
                }
              };

              const clampedStart = Math.max(0, Math.min(revealStartPos, view.state.doc.content.size));
              const clampedEnd = Math.max(clampedStart, Math.min(revealEndPos, view.state.doc.content.size));
              view.state.doc.nodesBetween(clampedStart, clampedEnd, (_node, pos, parent) => {
                if (parent === view.state.doc) {
                  collectBlockAt(pos);
                  return false;
                }
                return true;
              });
              if (targetElements.length === 0) {
                collectBlockAt(Math.max(0, view.state.selection.from - 1));
              }

              const lastInserted = targetElements[targetElements.length - 1];
              if (opts?.scrollToInserted && lastInserted) {
                lastInserted.scrollIntoView({
                  behavior: prefersReducedMotion() ? 'auto' : 'smooth',
                  block: 'center',
                });
              }
              if (opts?.animateReveal && targetElements.length > 0) {
                animateTypewriterReveal(targetElements, {
                  speedLevel: opts.revealSpeedLevel,
                });
              }
            }

            if (opts?.focusEditor === true) {
              view.focus();
            }
          });
          const updated = crepe.getMarkdown();
          onChangeRef.current(updated);
        } catch {
          // Safe fallback: append to end and refresh live Milkdown view
          const current = crepe.getMarkdown().trimEnd();
          const next = current ? `${current}\n\n${trimmed}\n` : `${trimmed}\n`;
          try {
            crepe.editor.action(replaceAll(next));
          } catch {
            // ignore if editor is already torn down
          }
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
