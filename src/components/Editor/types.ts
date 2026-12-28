import type { TypewriterSpeedLevel } from '../../lib/revealAnimation';

export interface InsertMarkdownOptions {
  focusEditor?: boolean;
  /** Smoothly centers the editor viewport on the newly inserted line/block. */
  scrollToInserted?: boolean;
  /** Plays the character-by-character typewriter reveal on inserted lines. */
  animateReveal?: boolean;
  /** Typing speed level (1 = slow, 2 = medium, 3 = fast, 4 = instant). */
  revealSpeedLevel?: TypewriterSpeedLevel;
}

export interface EditorHandle {
  insertMarkdown: (md: string, opts?: InsertMarkdownOptions) => void;
  scrollToHeading: (text: string, line?: number) => void;
  focus: () => void;
  getSelectedText: () => string;
}
