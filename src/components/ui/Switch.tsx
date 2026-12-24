export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel: string;
  disabled?: boolean;
  id?: string;
  className?: string;
}

/**
 * Tactile switch primitive (凹轨 + 凸起圆珠) with native ARIA switch role.
 */
export function Switch({
  checked,
  onChange,
  ariaLabel,
  disabled = false,
  id,
  className = '',
}: SwitchProps) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={`ln-switch ${className}`.trim()}
    >
      <span className="ln-switch-thumb" aria-hidden="true" />
    </button>
  );
}
