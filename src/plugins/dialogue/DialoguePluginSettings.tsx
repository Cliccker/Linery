import { useEffect, useId, useMemo, useState, type CSSProperties } from 'react';
import { RotateCcw } from 'lucide-react';
import { IconButton, SegmentedControl, type SegmentedOption } from '../../components/ui';
import {
  computeStepDelayMs,
  getTypewriterTiming,
  prefersReducedMotion,
} from '../../lib/revealAnimation';
import {
  clampTypingSpeed,
  DIALOGUE_TYPING_SPEED_OPTIONS,
  type DialogueInsertStyle,
  type DialogueSendKey,
  type DialogueTypingSpeed,
} from './dialogueModel';
import { useDialogueStore } from './useDialogueStore';

const SEND_KEY_OPTIONS: SegmentedOption<DialogueSendKey>[] = [
  { id: 'enter', label: 'Enter 发送' },
  { id: 'mod-enter', label: 'Ctrl+Enter 发送' },
];

const INSERT_STYLE_OPTIONS: SegmentedOption<DialogueInsertStyle>[] = [
  { id: 'paragraph', label: '正文' },
  { id: 'blockquote', label: '引用' },
];

const PREVIEW_SAMPLE_TEXT = '理发师说的稍微修一下，和老板说的稍微加个班是一套计量单位。';

function sliderVars(min: number, max: number, value: number): CSSProperties {
  return {
    '--attr-min': min,
    '--attr-max': max,
    '--control-value': value,
  } as CSSProperties;
}

function TypingSpeedPreview({
  speed,
  insertStyle,
  replayKey,
  onReplay,
}: {
  speed: DialogueTypingSpeed;
  insertStyle: DialogueInsertStyle;
  replayKey: number;
  onReplay: () => void;
}) {
  const chars = useMemo(() => Array.from(PREVIEW_SAMPLE_TEXT), []);
  const [visibleCount, setVisibleCount] = useState<number>(chars.length);
  const [isTyping, setIsTyping] = useState(false);

  useEffect(() => {
    const timing = getTypewriterTiming(speed);
    if (!timing || prefersReducedMotion()) {
      setVisibleCount(chars.length);
      setIsTyping(false);
      return;
    }

    let cancelled = false;
    let timer: number | null = null;
    let index = 0;

    setVisibleCount(0);
    setIsTyping(true);

    const stepNext = () => {
      if (cancelled) return;
      index += 1;
      setVisibleCount(index);
      if (index >= chars.length) {
        setIsTyping(false);
        return;
      }
      const delay = computeStepDelayMs(chars[index - 1], timing, chars.length);
      timer = window.setTimeout(stepNext, delay);
    };

    timer = window.setTimeout(stepNext, 90);

    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [chars, speed, replayKey]);

  const displayedText = chars.slice(0, visibleCount).join('');

  return (
    <div className="mt-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-hairline)] px-3 py-2.5 flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-[var(--ink-secondary)]">效果预览</span>
        <IconButton
          onClick={onReplay}
          title="重新演示输入效果"
          aria-label="重新演示输入效果"
          className="w-6 h-6"
        >
          <RotateCcw className="w-3 h-3" aria-hidden="true" />
        </IconButton>
      </div>

      <div
        className={`min-h-[2.4em] text-[13px] leading-[1.7] text-[var(--ink-primary)] ${
          insertStyle === 'blockquote'
            ? 'border-l-2 border-[var(--accent)] pl-2.5 text-[var(--ink-secondary)]'
            : ''
        }`}
        style={{ fontFamily: 'var(--font-editor)' }}
        aria-live="off"
      >
        <span>{displayedText}</span>
        {isTyping && (
          <span
            aria-hidden="true"
            className="inline-block w-[1.5px] h-[1em] ml-0.5 align-[-0.14em] rounded-full bg-[var(--accent)]"
          />
        )}
      </div>
    </div>
  );
}

export function DialoguePluginSettings() {
  const prefs = useDialogueStore((s) => s.prefs);
  const updatePrefs = useDialogueStore((s) => s.updatePrefs);
  const speedSliderId = useId();
  const [replayKey, setReplayKey] = useState(0);

  const currentSpeedMeta =
    DIALOGUE_TYPING_SPEED_OPTIONS.find((item) => item.level === prefs.typingSpeed) ??
    DIALOGUE_TYPING_SPEED_OPTIONS[1];

  const handleSpeedChange = (next: DialogueTypingSpeed) => {
    updatePrefs({ typingSpeed: next });
    setReplayKey((k) => k + 1);
  };

  return (
    <div className="mt-3 pt-3 border-t border-[var(--border-hairline)] flex flex-col gap-3">
      <div className="flex items-center justify-between gap-4 p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
        <div className="min-w-0">
          <div className="text-[12.5px] font-medium text-[var(--ink-primary)]">
            发送快捷键
          </div>
          <div className="text-[11.5px] text-[var(--ink-secondary)] mt-0.5 leading-relaxed">
            选择在悬浮对话框中发送句子到正文的按键方式。
          </div>
        </div>
        <SegmentedControl
          value={prefs.sendKey}
          onChange={(sendKey) => updatePrefs({ sendKey })}
          options={SEND_KEY_OPTIONS}
          ariaLabel="发送快捷键"
          className="shrink-0"
          itemClassName="px-2.5 py-1 whitespace-nowrap"
        />
      </div>

      <div className="flex items-center justify-between gap-4 p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
        <div className="min-w-0">
          <div className="text-[12.5px] font-medium text-[var(--ink-primary)]">
            插入正文格式
          </div>
          <div className="text-[11.5px] text-[var(--ink-secondary)] mt-0.5 leading-relaxed">
            发出内容写入文档时默认使用的排版样式，也可在对话框顶栏随时切换。
          </div>
        </div>
        <SegmentedControl
          value={prefs.insertStyle}
          onChange={(insertStyle) => {
            updatePrefs({ insertStyle });
            setReplayKey((k) => k + 1);
          }}
          options={INSERT_STYLE_OPTIONS}
          ariaLabel="插入正文格式"
          className="shrink-0"
          itemClassName="px-3 py-1 whitespace-nowrap"
        />
      </div>

      <div className="p-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-3">
          <label
            htmlFor={speedSliderId}
            className="text-[12.5px] font-medium text-[var(--ink-primary)]"
          >
            输入动画速度
          </label>
          <span className="ln-badge">{currentSpeedMeta.label}</span>
        </div>

        <div className="text-[11.5px] text-[var(--ink-secondary)] leading-relaxed">
          {currentSpeedMeta.desc}；系统开启减弱动态效果时自动直接输入。
        </div>

        <div className="pt-1">
          <input
            id={speedSliderId}
            type="range"
            min={1}
            max={4}
            step={1}
            value={prefs.typingSpeed}
            aria-valuetext={currentSpeedMeta.label}
            style={sliderVars(1, 4, prefs.typingSpeed)}
            onChange={(e) => handleSpeedChange(clampTypingSpeed(e.target.value))}
            className="ln-range"
          />
          <div className="relative h-6 select-none">
            {DIALOGUE_TYPING_SPEED_OPTIONS.map((opt, idx) => {
              const active = opt.level === prefs.typingSpeed;
              const lastIdx = DIALOGUE_TYPING_SPEED_OPTIONS.length - 1;
              const tickPos =
                idx === 0
                  ? '7.5px'
                  : idx === lastIdx
                  ? 'calc(100% - 7.5px)'
                  : `calc(7.5px + (100% - 15px) * ${idx} / ${lastIdx})`;
              const labelStyle: CSSProperties =
                idx === 0
                  ? { left: '0px' }
                  : idx === lastIdx
                  ? { right: '0px' }
                  : { left: tickPos, transform: 'translateX(-50%)' };
              return (
                <div key={opt.level}>
                  <span
                    aria-hidden="true"
                    style={{ left: tickPos }}
                    className={`pointer-events-none absolute top-0 -translate-x-1/2 w-[1.5px] h-1.5 rounded-full transition-colors ${
                      opt.level <= prefs.typingSpeed
                        ? 'bg-[var(--accent)]/60'
                        : 'bg-[var(--border-strong)]'
                    }`}
                  />
                  <button
                    type="button"
                    style={labelStyle}
                    onClick={() => handleSpeedChange(opt.level)}
                    className={`absolute top-2 text-[11px] whitespace-nowrap cursor-pointer bg-transparent border-0 p-0 leading-none transition-colors ${
                      active
                        ? 'text-[var(--accent)] font-medium'
                        : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <TypingSpeedPreview
          speed={prefs.typingSpeed}
          insertStyle={prefs.insertStyle}
          replayKey={replayKey}
          onReplay={() => setReplayKey((k) => k + 1)}
        />
      </div>

      <p className="text-[11.5px] text-[var(--ink-secondary)] leading-relaxed">
        启用插件后，按 Ctrl / Cmd + Shift + D 或点击底部状态栏入口即可呼出可拖动、可缩放的悬浮对话框，发送的每一句都会直接落入当前文档。
      </p>
    </div>
  );
}
