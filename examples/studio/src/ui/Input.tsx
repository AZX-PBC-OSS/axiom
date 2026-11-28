import type { LucideIcon } from 'lucide-react';
import type { InputHTMLAttributes, ReactElement } from 'react';
import { Icon } from './Icon.js';
import { cx } from './shared.js';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  readonly invalid?: boolean;
  readonly leadingIcon?: LucideIcon | undefined;
}

/**
 * A 32px input. `invalid` is the prop a Field wires to `aria-invalid`; the visual border and the
 * attribute come from the same value, so a red field is never silently valid to a screen reader.
 */

export function Input({
  invalid = false,
  leadingIcon,
  className,
  ...rest
}: InputProps): ReactElement {
  const control = (
    <input
      {...rest}
      aria-invalid={invalid ? true : rest['aria-invalid']}
      className={cx('ui-input', className)}
    />
  );

  if (leadingIcon === undefined) return control;

  return (
    <span className="ui-input-wrap">
      <Icon icon={leadingIcon} className="ui-input-wrap__icon" />
      {control}
    </span>
  );
}
