import type { ReactElement } from 'react';
import { cx } from './shared.js';

export interface SpinnerProps {
  /** Announced by the status role. Keep it short: "Loading", "Saving". */
  readonly label: string;
  /** Hides the spinner from AT when the control around it already announces `aria-busy`. */
  readonly decorative?: boolean;
  readonly className?: string | undefined;
}

/**
 * A rotating square whose corners read the kit's radius alias. Reduced motion stops the
 * rotation and leaves the accent edge in place.
 */

export function Spinner({ label, decorative = false, className }: SpinnerProps): ReactElement {
  return (
    <span
      className={cx('ui-spinner', className)}
      role={decorative ? undefined : 'status'}
      aria-live={decorative ? undefined : 'polite'}
      aria-hidden={decorative ? true : undefined}
      data-ui="spinner"
    >
      <span className="ui-visually-hidden">{label}</span>
    </span>
  );
}
