import type { LucideIcon } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { Icon } from './Icon.js';

export interface EmptyStateProps {
  readonly title: string;
  readonly description: string;
  readonly icon?: LucideIcon | undefined;
  readonly action?: ReactNode;
}

/** An empty region is a surface with a hairline border, not a large tinted card. */

export function EmptyState({ title, description, icon, action }: EmptyStateProps): ReactElement {
  return (
    <div className="ui-empty-state" data-ui="empty-state">
      {icon === undefined ? null : <Icon icon={icon} className="ui-empty-state__icon" />}
      <h3 className="ui-empty-state__title">{title}</h3>
      <p className="ui-empty-state__description">{description}</p>
      {action === undefined ? null : <div className="ui-empty-state__action">{action}</div>}
    </div>
  );
}
