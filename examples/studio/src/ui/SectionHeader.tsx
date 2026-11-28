import type { ReactElement, ReactNode } from 'react';
import { cx } from './shared.js';

export interface SectionHeaderProps {
  readonly title: string;
  readonly eyebrow?: string | undefined;
  readonly description?: string | undefined;
  readonly actions?: ReactNode;
  /** h2 for a page section, h3 for a panel inside one. */
  readonly level?: 2 | 3;
  readonly className?: string | undefined;
  /** The heading's id, so a jump can focus the name rather than an unnamed region. */
  readonly headingId?: string | undefined;
}

/**
 * The section's typographic distinction: an 11px tracked eyebrow, an 18px title, a 13px
 * description and actions at the trailing edge. The hairline underneath does the separating, so
 * the header needs no fill or shadow.
 */

export function SectionHeader({
  title,
  eyebrow,
  description,
  actions,
  level = 2,
  className,
  headingId,
}: SectionHeaderProps): ReactElement {
  const Heading = level === 3 ? 'h3' : 'h2';

  return (
    <div className={cx('ui-section-header', className)}>
      <div className="ui-section-header__main">
        {eyebrow === undefined ? null : <p className="ui-section-header__eyebrow">{eyebrow}</p>}
        <Heading id={headingId} className="ui-section-header__title">
          {title}
        </Heading>
        {description === undefined ? null : (
          <p className="ui-section-header__description">{description}</p>
        )}
      </div>
      {actions === undefined ? null : <div className="ui-section-header__actions">{actions}</div>}
    </div>
  );
}
