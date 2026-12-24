import type { ReactNode } from 'react';

export interface SegmentedOption<T extends string> {
  id: T;
  label: ReactNode;
  title?: string;
  ariaLabel?: string;
}

export interface SegmentedControlProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: readonly SegmentedOption<T>[];
  ariaLabel: string;
  disabled?: boolean;
  className?: string;
  itemClassName?: string;
}

/**
 * Tactile segmented control (凹轨 + 凸起滑块) with WAI-ARIA radiogroup semantics,
 * roving tabindex, and Arrow / Home / End keyboard navigation.
 */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  disabled = false,
  className = '',
  itemClassName = 'px-2.5 py-1',
}: SegmentedControlProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      className={`ln-segmented ${className}`.trim()}
    >
      {options.map((opt, index) => {
        const checked = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={opt.ariaLabel}
            title={opt.title}
            disabled={disabled}
            tabIndex={checked ? 0 : -1}
            onClick={() => {
              if (!disabled && !checked) onChange(opt.id);
            }}
            onKeyDown={(e) => {
              if (disabled) return;
              let nextIdx: number | null = null;
              if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                nextIdx = (index + 1) % options.length;
              } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                nextIdx = (index - 1 + options.length) % options.length;
              } else if (e.key === 'Home') {
                nextIdx = 0;
              } else if (e.key === 'End') {
                nextIdx = options.length - 1;
              }
              if (nextIdx === null) return;
              e.preventDefault();
              const nextOpt = options[nextIdx];
              if (!nextOpt) return;
              onChange(nextOpt.id);
              const buttons = e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                '[role="radio"]'
              );
              buttons?.[nextIdx]?.focus();
            }}
            className={`ln-segmented-item ${itemClassName}`.trim()}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
