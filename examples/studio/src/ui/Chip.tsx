import type { LucideIcon } from 'lucide-react';
import type { HTMLAttributes, ReactElement, ReactNode } from 'react';
import { Icon } from './Icon.js';
import { cx } from './shared.js';

export type ChipTone = 'neutral' | 'accent' | 'danger';

export interface ChipProps extends Omit<HTMLAttributes<HTMLSpanElement>, 'children'> {
  readonly children: ReactNode;
  readonly tone?: ChipTone;
  readonly icon?: LucideIcon | undefined;
  readonly className?: string | undefined;
}

/** A compact status token: 20px tall, uppercase 11px, and never allowed to wrap. */

export function Chip({
  children,
  tone = 'neutral',
  icon,
  className,
  ...rest
}: ChipProps): ReactElement {
  return (
    <span
      {...rest}
      className={cx('ui-chip', tone === 'neutral' ? false : `ui-chip--${tone}`, className)}
      data-ui="chip"
    >
      {icon === undefined ? null : <Icon icon={icon} />}
      {children}
    </span>
  );
}
