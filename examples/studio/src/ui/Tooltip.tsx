import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import type { ReactElement } from 'react';
import { PortalRoot } from './PortalRoot.js';

export interface TooltipProps {
  readonly label: string;
  /** A single focusable element; the description is attached by Radix. */
  readonly children: ReactElement;
  readonly side?: 'top' | 'right' | 'bottom' | 'left';
}

/**
 * A short description for a control that already has a name — it never replaces the name. The
 * provider is local so one import is enough at a call site, and it opens on hover and on keyboard
 * focus.
 */

export function Tooltip({ label, children, side = 'top' }: TooltipProps): ReactElement {
  return (
    <PortalRoot>
      {(container) => (
        <TooltipPrimitive.Provider delayDuration={200}>
          <TooltipPrimitive.Root>
            <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
            <TooltipPrimitive.Portal container={container ?? undefined}>
              <TooltipPrimitive.Content
                className="ui-tooltip-content"
                side={side}
                sideOffset={4}
                data-ui="tooltip"
              >
                {label}
              </TooltipPrimitive.Content>
            </TooltipPrimitive.Portal>
          </TooltipPrimitive.Root>
        </TooltipPrimitive.Provider>
      )}
    </PortalRoot>
  );
}
