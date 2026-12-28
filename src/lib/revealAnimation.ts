export type TypewriterSpeedLevel = 1 | 2 | 3 | 4;

export interface TypewriterTiming {
  charMs: number;
  commaPauseMs: number;
  sentencePauseMs: number;
  maxTotalMs: number;
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Returns character typing timing parameters for levels 1-3,
 * or null for level 4 (instant / direct input).
 */
export function getTypewriterTiming(level: TypewriterSpeedLevel): TypewriterTiming | null {
  switch (level) {
    case 1:
      return { charMs: 88, commaPauseMs: 110, sentencePauseMs: 185, maxTotalMs: 5200 };
    case 2:
      return { charMs: 54, commaPauseMs: 75, sentencePauseMs: 135, maxTotalMs: 3400 };
    case 3:
      return { charMs: 24, commaPauseMs: 35, sentencePauseMs: 65, maxTotalMs: 1800 };
    case 4:
      return null;
  }
}

export function computeStepDelayMs(
  ch: string,
  timing: TypewriterTiming,
  totalChars: number
): number {
  const baseMs =
    totalChars > 60
      ? Math.max(14, Math.floor(timing.maxTotalMs / totalChars))
      : timing.charMs;
  if (/[。！？.!?…]/.test(ch)) return baseMs + timing.sentencePauseMs;
  if (/[，、；：,;:]/.test(ch)) return baseMs + timing.commaPauseMs;
  return baseMs;
}

const TYPING_HIGHLIGHT_NAME = 'ln-typing-hidden';

interface CharStep {
  node: Text;
  startOffset: number;
  endOffset: number;
  char: string;
}

interface HighlightRegistryLike {
  get: (name: string) => HighlightLike | undefined;
  set: (name: string, highlight: HighlightLike) => void;
  delete: (name: string) => boolean;
}

interface HighlightLike {
  add: (range: Range) => void;
  delete: (range: Range) => boolean;
  size: number;
}

function getOrCreateTypingHighlight(): {
  registry: HighlightRegistryLike;
  highlight: HighlightLike;
} | null {
  if (typeof window === 'undefined' || typeof CSS === 'undefined') return null;
  const registry = (CSS as unknown as { highlights?: HighlightRegistryLike }).highlights;
  const HighlightCtor = (
    window as unknown as { Highlight?: new () => HighlightLike }
  ).Highlight;
  if (!registry || !HighlightCtor) return null;

  let highlight = registry.get(TYPING_HIGHLIGHT_NAME);
  if (!highlight) {
    highlight = new HighlightCtor();
    registry.set(TYPING_HIGHLIGHT_NAME, highlight);
  }
  return { registry, highlight };
}

export type RevealTarget = HTMLElement | Range;

function isRangeTarget(target: RevealTarget): target is Range {
  return (
    typeof (target as Range).startContainer !== 'undefined' &&
    typeof (target as Range).endContainer !== 'undefined' &&
    typeof (target as Range).startOffset === 'number' &&
    typeof (target as Range).endOffset === 'number'
  );
}

function pushTextSliceSteps(
  textNode: Text,
  startOffset: number,
  endOffset: number,
  steps: CharStep[]
) {
  const data = textNode.data;
  const start = Math.max(0, Math.min(startOffset, data.length));
  const end = Math.max(start, Math.min(endOffset, data.length));
  if (start >= end) return;

  let offset = start;
  for (const ch of data.slice(start, end)) {
    const nextOffset = offset + ch.length;
    steps.push({
      node: textNode,
      startOffset: offset,
      endOffset: nextOffset,
      char: ch,
    });
    offset = nextOffset;
  }
}

function collectCharSteps(targets: readonly RevealTarget[]): CharStep[] {
  const steps: CharStep[] = [];
  for (const target of targets) {
    if (isRangeTarget(target)) {
      if (
        target.startContainer === target.endContainer &&
        target.startContainer.nodeType === 3
      ) {
        pushTextSliceSteps(
          target.startContainer as Text,
          target.startOffset,
          target.endOffset,
          steps
        );
        continue;
      }
      const root = target.commonAncestorContainer;
      if (!root) continue;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let current = walker.nextNode();
      while (current) {
        const textNode = current as Text;
        const intersects =
          typeof target.intersectsNode === 'function'
            ? target.intersectsNode(textNode)
            : true;
        if (intersects && textNode.data.length > 0) {
          const start = textNode === target.startContainer ? target.startOffset : 0;
          const end =
            textNode === target.endContainer ? target.endOffset : textNode.data.length;
          pushTextSliceSteps(textNode, start, end, steps);
        }
        current = walker.nextNode();
      }
      continue;
    }

    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
    let current = walker.nextNode();
    while (current) {
      const textNode = current as Text;
      if (textNode.data.length > 0) {
        pushTextSliceSteps(textNode, 0, textNode.data.length, steps);
      }
      current = walker.nextNode();
    }
  }
  return steps;
}

/**
 * Reveals newly inserted document text character-by-character directly at the
 * cursor position with zero background selection wash and zero DOM mutations
 * inside ProseMirror / CodeMirror (powered by CSS Custom Highlight API).
 */
export function animateTypewriterReveal(
  targets: readonly RevealTarget[],
  opts?: {
    speedLevel?: TypewriterSpeedLevel;
    clipContainer?: HTMLElement | null;
  }
): () => void {
  const noop = () => {};
  const timing = getTypewriterTiming(opts?.speedLevel ?? 2);
  if (!timing || targets.length === 0 || prefersReducedMotion()) return noop;

  const connected = targets.filter((target) =>
    isRangeTarget(target)
      ? Boolean(target.startContainer?.isConnected && target.endContainer?.isConnected)
      : target.isConnected
  );
  if (connected.length === 0) return noop;

  const steps = collectCharSteps(connected);
  if (steps.length === 0) return noop;

  const hlHandle = getOrCreateTypingHighlight();
  if (!hlHandle) {
    for (const target of connected) {
      if (!isRangeTarget(target) && typeof target.animate === 'function') {
        target.animate([{ opacity: 0.2 }, { opacity: 1 }], {
          duration: 300,
          easing: 'ease-out',
        });
      }
    }
    return noop;
  }

  const { registry, highlight } = hlHandle;
  const lastStep = steps[steps.length - 1];
  const hiddenRange = document.createRange();
  try {
    hiddenRange.setStart(steps[0].node, steps[0].startOffset);
    hiddenRange.setEnd(lastStep.node, lastStep.endOffset);
  } catch {
    return noop;
  }

  highlight.add(hiddenRange);

  const caretEl = document.createElement('span');
  caretEl.className = 'ln-typing-caret';
  caretEl.setAttribute('aria-hidden', 'true');
  document.body.appendChild(caretEl);

  const clipEl = opts?.clipContainer ?? null;
  let revealed = 0;
  let lastTickAt = performance.now();
  let accumulator = 0;
  let rafId = 0;
  let finished = false;

  const positionCaret = () => {
    const rects = hiddenRange.getClientRects();
    const first = rects[0];
    if (!first || first.height <= 0) {
      caretEl.style.opacity = '0';
      return;
    }

    const rawTop = first.top + 2;
    const rawHeight = Math.max(14, Math.round(first.height - 4));
    const rawBottom = rawTop + rawHeight;

    if (clipEl && clipEl.isConnected) {
      const clip = clipEl.getBoundingClientRect();
      if (
        rawBottom <= clip.top ||
        rawTop >= clip.bottom ||
        first.left < clip.left ||
        first.left > clip.right
      ) {
        caretEl.style.opacity = '0';
        return;
      }
      const clampedTop = Math.max(rawTop, clip.top);
      const clampedBottom = Math.min(rawBottom, clip.bottom);
      const visibleHeight = Math.round(clampedBottom - clampedTop);
      if (visibleHeight <= 2) {
        caretEl.style.opacity = '0';
        return;
      }
      caretEl.style.opacity = '0.85';
      caretEl.style.transform = `translate3d(${Math.round(first.left)}px, ${Math.round(
        clampedTop
      )}px, 0)`;
      caretEl.style.height = `${visibleHeight}px`;
      return;
    }

    caretEl.style.opacity = '0.85';
    caretEl.style.transform = `translate3d(${Math.round(first.left)}px, ${Math.round(
      rawTop
    )}px, 0)`;
    caretEl.style.height = `${rawHeight}px`;
  };

  const onClipScroll = () => {
    if (!finished) positionCaret();
  };
  clipEl?.addEventListener('scroll', onClipScroll, { passive: true });

  const cleanup = () => {
    if (finished) return;
    finished = true;
    if (rafId) window.cancelAnimationFrame(rafId);
    clipEl?.removeEventListener('scroll', onClipScroll);
    highlight.delete(hiddenRange);
    if (highlight.size === 0) {
      registry.delete(TYPING_HIGHLIGHT_NAME);
    }
    caretEl.remove();
  };

  positionCaret();

  const tick = (now: number) => {
    if (finished) return;

    if (!steps[revealed]?.node.isConnected || !lastStep.node.isConnected) {
      cleanup();
      return;
    }

    const delta = Math.min(120, Math.max(0, now - lastTickAt));
    lastTickAt = now;
    accumulator += delta;

    while (revealed < steps.length) {
      const needed = computeStepDelayMs(steps[revealed].char, timing, steps.length);
      if (accumulator < needed) break;
      accumulator -= needed;
      revealed += 1;
    }

    if (revealed >= steps.length) {
      cleanup();
      return;
    }

    try {
      const nextStep = steps[revealed];
      hiddenRange.setStart(nextStep.node, nextStep.startOffset);
      positionCaret();
    } catch {
      cleanup();
      return;
    }

    rafId = window.requestAnimationFrame(tick);
  };

  rafId = window.requestAnimationFrame(tick);
  return cleanup;
}
