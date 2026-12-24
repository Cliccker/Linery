import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant =
  | 'default'
  | 'primary'
  | 'ghost'
  | 'danger'
  | 'danger-outline';

export type ButtonSize = 'xs' | 'sm' | 'md';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  ref?: Ref<HTMLButtonElement>;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
  children: ReactNode;
}

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  default: 'ln-btn-default',
  primary: 'ln-btn-primary',
  ghost: 'ln-btn-ghost',
  danger: 'ln-btn-danger',
  'danger-outline': 'ln-btn-danger-outline',
};

const SIZE_CLASS: Record<ButtonSize, string> = {
  xs: 'ln-btn-xs',
  sm: 'ln-btn-sm',
  md: 'ln-btn-md',
};

export function Button({
  ref,
  variant = 'default',
  size = 'sm',
  loading = false,
  icon,
  disabled,
  className = '',
  type = 'button',
  children,
  ...rest
}: ButtonProps) {
  const isDisabled = Boolean(disabled || loading);
  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={`ln-btn ${VARIANT_CLASS[variant]} ${SIZE_CLASS[size]} ${className}`.trim()}
      {...rest}
    >
      {loading ? (
        <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" aria-hidden="true" />
      ) : icon ? (
        <span className="inline-flex items-center justify-center shrink-0" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <span>{children}</span>
    </button>
  );
}

export type IconButtonTone = 'neutral' | 'active' | 'accent' | 'dirty' | 'danger';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  ref?: Ref<HTMLButtonElement>;
  tactile?: boolean;
  tone?: IconButtonTone;
  children: ReactNode;
}

const ICON_TONE_CLASS: Record<IconButtonTone, string> = {
  neutral: '',
  active: 'ln-icon-btn-active',
  accent: 'ln-icon-btn-accent',
  dirty: 'ln-icon-btn-dirty',
  danger: 'ln-icon-btn-danger',
};

export function IconButton({
  ref,
  tactile = false,
  tone = 'neutral',
  className = '',
  type = 'button',
  children,
  ...rest
}: IconButtonProps) {
  return (
    <button
      ref={ref}
      type={type}
      className={`ln-icon-btn ${tactile ? 'ln-icon-btn-tactile' : ''} ${ICON_TONE_CLASS[tone]} ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}
