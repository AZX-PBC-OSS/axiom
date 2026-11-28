import * as PopoverPrimitive from '@radix-ui/react-popover';
import type { ReactElement, ReactNode } from 'react';
import { useId } from 'react';

export interface PopoverProps {
  /** A single focusable element: Radix composes its opener behaviour onto it. */
  readonly trigger: ReactElement;
  readonly title?: string | undefined;
  readonly children: ReactNode;
  readonly align?: 'start' | 'center' | 'end';
}

/**
 * A non-modal panel anchored to its trigger. Radix closes it on Escape and on an outside press and
 * returns focus; the content stays square, with the same hairline and surface step as every other
 * floating surface.
 */

export function Popover({ trigger, title, children, align = 'start' }: PopoverProps): ReactElement {
  const titleId = useId();

  return (
    <PopoverPrimitive.Root>
      <PopoverPrimitive.Trigger asChild>{trigger}</PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          className="ui-popover-content"
          align={align}
          sideOffset={4}
          aria-labelledby={title === undefined ? undefined : titleId}
          aria-label={title === undefined ? 'Popover' : undefined}
          data-ui="popover"
        >
          {title === undefined ? null : (
            <h3 className="ui-popover-title" id={titleId}>
              {title}
            </h3>
          )}
          {children}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
