import type { LucideIcon } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactElement } from 'react';
import { Icon } from './Icon.js';
import { Spinner } from './Spinner.js';
import { cx } from './shared.js';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant;
  readonly leadingIcon?: LucideIcon | undefined;
  readonly trailingIcon?: LucideIcon | undefined;
  /** Shows the square spinner and disables the control; the name stays from `children`. */
  readonly loading?: boolean;
}

/**
 * The kit's one button height is 32px and its label never wraps. A loading button keeps its
 * accessible name, announces `aria-busy`, and is not clickable until the work settles.
 */

export function Button({
  variant = 'secondary',
  leadingIcon,
  trailingIcon,
  loading = false,
  className,
  children,
  type = 'button',
  disabled = false,
  ...rest
}: ButtonProps): ReactElement {
  return (
    <button
      {...rest}
      type={type}
      className={cx('ui-button', `ui-button--${variant}`, className)}
      disabled={disabled || loading}
      aria-busy={loading ? true : undefined}
      data-loading={loading ? 'true' : undefined}
    >
      {loading ? (
        <Spinner label="Loading" decorative />
      ) : leadingIcon ? (
        <Icon icon={leadingIcon} />
      ) : null}
      {children}
      {trailingIcon ? <Icon icon={trailingIcon} /> : null}
    </button>
  );
}
