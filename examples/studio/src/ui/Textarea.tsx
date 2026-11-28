import type { ReactElement, TextareaHTMLAttributes } from 'react';
import { cx } from './shared.js';

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  readonly invalid?: boolean;
}

/** A resizable multiline field; validation state is the same `aria-invalid` contract as Input. */

export function Textarea({
  invalid = false,
  className,
  rows = 3,
  ...rest
}: TextareaProps): ReactElement {
  return (
    <textarea
      {...rest}
      rows={rows}
      aria-invalid={invalid ? true : rest['aria-invalid']}
      className={cx('ui-textarea', className)}
    />
  );
}
