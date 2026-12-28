import type { TypewriterSpeedLevel } from '../../lib/revealAnimation';

export type DialogueInsertStyle = 'paragraph' | 'blockquote';
export type DialogueSendKey = 'enter' | 'mod-enter';
export type DialogueTypingSpeed = TypewriterSpeedLevel;

export interface DialoguePrefs {
  sendKey: DialogueSendKey;
  insertStyle: DialogueInsertStyle;
  typingSpeed: DialogueTypingSpeed;
}

export const DIALOGUE_TYPING_SPEED_OPTIONS: ReadonlyArray<{
  level: DialogueTypingSpeed;
  label: string;
  desc: string;
}> = [
  { level: 1, label: '慢速', desc: '从容舒缓，逐字显现' },
  { level: 2, label: '适中', desc: '自然顺畅的打字节奏' },
  { level: 3, label: '快速', desc: '明快利落，快速打出' },
  { level: 4, label: '直接输入', desc: '跳过逐字动画，立即插入正文' },
];

export function clampTypingSpeed(value: unknown): DialogueTypingSpeed {
  const num = Number(value);
  if (num === 1 || num === 2 || num === 3 || num === 4) return num;
  return 2;
}

export interface DialogueBoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ViewportBounds {
  width: number;
  height: number;
  topInset?: number;
  bottomInset?: number;
  sideInset?: number;
}

export type DialogueResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export const DIALOGUE_MIN_WIDTH = 280;
export const DIALOGUE_MAX_WIDTH = 760;
export const DIALOGUE_MIN_HEIGHT = 104;
export const DIALOGUE_MAX_HEIGHT = 420;
export const DIALOGUE_DEFAULT_WIDTH = 460;
export const DIALOGUE_DEFAULT_HEIGHT = 136;

export const DEFAULT_DIALOGUE_PREFS: DialoguePrefs = {
  sendKey: 'enter',
  insertStyle: 'paragraph',
  typingSpeed: 2,
};

export function formatDialogueForInsert(
  rawText: string,
  style: DialogueInsertStyle
): string {
  const cleaned = rawText.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return '';
  if (style === 'blockquote') {
    const quoted = cleaned
      .split('\n')
      .map((line) => (line.trim().length > 0 ? `> ${line}` : '>'))
      .join('\n');
    return `\n${quoted}\n\n`;
  }
  return `\n${cleaned}\n\n`;
}

export function computeDefaultBoxRect(
  viewport: ViewportBounds,
  anchorRect?: { left: number; width: number; bottom: number } | null
): DialogueBoxRect {
  const topInset = viewport.topInset ?? 52;
  const bottomInset = viewport.bottomInset ?? 40;
  const sideInset = viewport.sideInset ?? 16;

  const availW = Math.max(DIALOGUE_MIN_WIDTH, viewport.width - sideInset * 2);
  const availH = Math.max(DIALOGUE_MIN_HEIGHT, viewport.height - topInset - bottomInset);

  const width = Math.round(Math.min(DIALOGUE_DEFAULT_WIDTH, availW));
  const height = Math.round(Math.min(DIALOGUE_DEFAULT_HEIGHT, availH));

  const centerX = anchorRect
    ? anchorRect.left + (anchorRect.width - width) / 2
    : (viewport.width - width) / 2;
  const targetY = anchorRect
    ? anchorRect.bottom - height - 24
    : viewport.height - bottomInset - height - 12;

  return clampBoxRect({ x: centerX, y: targetY, width, height }, viewport);
}

export function clampBoxRect(
  rect: DialogueBoxRect,
  viewport: ViewportBounds
): DialogueBoxRect {
  const topInset = viewport.topInset ?? 46;
  const bottomInset = viewport.bottomInset ?? 34;
  const sideInset = viewport.sideInset ?? 12;

  const maxW = Math.max(
    DIALOGUE_MIN_WIDTH,
    Math.min(DIALOGUE_MAX_WIDTH, viewport.width - sideInset * 2)
  );
  const maxH = Math.max(
    DIALOGUE_MIN_HEIGHT,
    Math.min(DIALOGUE_MAX_HEIGHT, viewport.height - topInset - bottomInset)
  );

  const width = Math.round(Math.min(maxW, Math.max(DIALOGUE_MIN_WIDTH, rect.width)));
  const height = Math.round(Math.min(maxH, Math.max(DIALOGUE_MIN_HEIGHT, rect.height)));

  const maxX = Math.max(sideInset, viewport.width - sideInset - width);
  const maxY = Math.max(topInset, viewport.height - bottomInset - height);

  const x = Math.round(Math.min(maxX, Math.max(sideInset, rect.x)));
  const y = Math.round(Math.min(maxY, Math.max(topInset, rect.y)));

  return { x, y, width, height };
}

/**
 * Computes an 8-direction resize while strictly anchoring the opposite edge(s)
 * against min/max box constraints and viewport insets (zero opposite-edge drift).
 */
export function computeResizedBoxRect(
  origin: DialogueBoxRect,
  dir: DialogueResizeDirection,
  dx: number,
  dy: number,
  viewport: ViewportBounds
): DialogueBoxRect {
  const topInset = viewport.topInset ?? 46;
  const bottomInset = viewport.bottomInset ?? 34;
  const sideInset = viewport.sideInset ?? 12;

  const maxW = Math.max(
    DIALOGUE_MIN_WIDTH,
    Math.min(DIALOGUE_MAX_WIDTH, viewport.width - sideInset * 2)
  );
  const maxH = Math.max(
    DIALOGUE_MIN_HEIGHT,
    Math.min(DIALOGUE_MAX_HEIGHT, viewport.height - topInset - bottomInset)
  );

  let { x, y, width, height } = origin;

  if (dir.includes('e')) {
    const maxEastW = Math.max(
      DIALOGUE_MIN_WIDTH,
      Math.min(maxW, viewport.width - sideInset - origin.x)
    );
    width = Math.round(Math.min(maxEastW, Math.max(DIALOGUE_MIN_WIDTH, origin.width + dx)));
  }

  if (dir.includes('s')) {
    const maxSouthH = Math.max(
      DIALOGUE_MIN_HEIGHT,
      Math.min(maxH, viewport.height - bottomInset - origin.y)
    );
    height = Math.round(Math.min(maxSouthH, Math.max(DIALOGUE_MIN_HEIGHT, origin.height + dy)));
  }

  if (dir.includes('w')) {
    const right = origin.x + origin.width;
    const maxWestW = Math.max(DIALOGUE_MIN_WIDTH, Math.min(maxW, right - sideInset));
    width = Math.round(Math.min(maxWestW, Math.max(DIALOGUE_MIN_WIDTH, origin.width - dx)));
    x = Math.round(right - width);
  }

  if (dir.includes('n')) {
    const bottom = origin.y + origin.height;
    const maxNorthH = Math.max(DIALOGUE_MIN_HEIGHT, Math.min(maxH, bottom - topInset));
    height = Math.round(Math.min(maxNorthH, Math.max(DIALOGUE_MIN_HEIGHT, origin.height - dy)));
    y = Math.round(bottom - height);
  }

  return clampBoxRect({ x, y, width, height }, viewport);
}

export function serializePrefs(prefs: DialoguePrefs): string {
  return JSON.stringify(prefs);
}

export function deserializePrefs(raw: string | undefined | null): DialoguePrefs {
  if (!raw || !raw.trim()) return { ...DEFAULT_DIALOGUE_PREFS };
  try {
    const parsed = JSON.parse(raw) as Partial<DialoguePrefs> & {
      animationEnabled?: boolean;
    };
    let typingSpeed: DialogueTypingSpeed = DEFAULT_DIALOGUE_PREFS.typingSpeed;
    if (
      parsed.typingSpeed === 1 ||
      parsed.typingSpeed === 2 ||
      parsed.typingSpeed === 3 ||
      parsed.typingSpeed === 4
    ) {
      typingSpeed = parsed.typingSpeed;
    } else if (typeof parsed.animationEnabled === 'boolean') {
      typingSpeed = parsed.animationEnabled ? 2 : 4;
    }
    return {
      sendKey: parsed.sendKey === 'mod-enter' ? 'mod-enter' : 'enter',
      insertStyle: parsed.insertStyle === 'blockquote' ? 'blockquote' : 'paragraph',
      typingSpeed,
    };
  } catch {
    return { ...DEFAULT_DIALOGUE_PREFS };
  }
}

export function serializeBoxRect(rect: DialogueBoxRect): string {
  return JSON.stringify(rect);
}

export function deserializeBoxRect(raw: string | undefined | null): DialogueBoxRect | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<DialogueBoxRect>;
    if (
      typeof parsed.x === 'number' &&
      typeof parsed.y === 'number' &&
      typeof parsed.width === 'number' &&
      typeof parsed.height === 'number' &&
      Number.isFinite(parsed.x) &&
      Number.isFinite(parsed.y) &&
      Number.isFinite(parsed.width) &&
      Number.isFinite(parsed.height)
    ) {
      return {
        x: parsed.x,
        y: parsed.y,
        width: parsed.width,
        height: parsed.height,
      };
    }
    return null;
  } catch {
    return null;
  }
}
