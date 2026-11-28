import type { LucideIcon } from 'lucide-react';
import type { ReactElement } from 'react';
import { cx } from './shared.js';

/**
 * One Lucide icon at the kit's only icon size and stroke.
 *
 * The size is CSS (`--ui-icon-size`) rather than a `size` prop so a density change is one token,
 * and every icon rendered through here is decorative: the label beside it, or the control's
 * accessible name, carries the meaning.
 */

export interface IconProps {
  readonly icon: LucideIcon;
  readonly className?: string | undefined;
}

export function Icon({ icon: Glyph, className }: IconProps): ReactElement {
  return <Glyph aria-hidden="true" className={cx('ui-icon', className)} strokeWidth={1.5} />;
}
