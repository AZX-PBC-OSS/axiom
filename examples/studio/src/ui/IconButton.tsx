import type { LucideIcon } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactElement } from 'react';
import { Icon } from './Icon.js';
import type { ButtonVariant } from './Button.js';
import { cx } from './shared.js';

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'children'> {
  /** Required by type and by the DOM: an icon alone has no accessible name without it. */
  readonly label: string;
  readonly icon: LucideIcon;
  readonly variant?: ButtonVariant;
}

/**
 * A 32×32 icon-only button whose name is a prop rather than a child. There is no way to render one
 * without an accessible name, which is why the gallery's accessibility test is exact rather than
 * heuristic.
 */

export function IconButton({
  label,
  icon,
  variant = 'secondary',
  className,
  type = 'button',
  ...rest
}: IconButtonProps): ReactElement {
  return (
    <button
      {...rest}
      type={type}
      aria-label={label}
      className={cx('ui-button', 'ui-icon-button', `ui-button--${variant}`, className)}
      data-ui="icon-button"
    >
      <Icon icon={icon} />
    </button>
  );
}
