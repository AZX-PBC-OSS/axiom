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
 * A square spinner, not a ring: the kit's geometry is square, and a rotating dashed square reads
 * as motion without breaking the radius rule. Reduced motion stops the rotation and leaves the
 * accent edge in place.
 */

export function Spinner({ label, className }: SpinnerProps): ReactElement {
  return (
    <span
      className={cx('ui-spinner', className)}
      role="status"
      aria-live="polite"
      data-ui="spinner"
    >
      <span className="ui-visually-hidden">{label}</span>
    </span>
  );
}
