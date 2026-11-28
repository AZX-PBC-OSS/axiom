import { AlertCircle, AlertTriangle, Info } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { Icon } from './Icon.js';
import { cx } from './shared.js';

export type InlineNoteTone = 'info' | 'warn' | 'error';

const TONE_ICON: Readonly<Record<InlineNoteTone, LucideIcon>> = {
  info: Info,
  warn: AlertTriangle,
  error: AlertCircle,
};

export interface InlineNoteProps {
  readonly tone: InlineNoteTone;
  readonly title?: string | undefined;
  readonly children: ReactNode;
  readonly className?: string | undefined;
}

/**
 * A note with an icon, an optional uppercase title and body copy. Error is an alert; info and warn
 * are statuses. The tone carries the border and fill, and the icon and words repeat the meaning so
 * colour is never the only signal.
 */

export function InlineNote({ tone, title, children, className }: InlineNoteProps): ReactElement {
  return (
    <div
      className={cx('ui-inline-note', `ui-inline-note--${tone}`, className)}
      role={tone === 'error' ? 'alert' : 'status'}
      data-ui="inline-note"
    >
      <Icon icon={TONE_ICON[tone]} className="ui-inline-note__icon" />
      <div className="ui-inline-note__body">
        {title === undefined ? null : <p className="ui-inline-note__title">{title}</p>}
        <p className="ui-inline-note__text">{children}</p>
      </div>
    </div>
  );
}
