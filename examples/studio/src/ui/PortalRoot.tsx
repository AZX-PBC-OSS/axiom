import type { ReactElement, ReactNode } from 'react';
import { useState } from 'react';

/**
 * Keeps a floating surface in the DOM ancestry of its trigger.
 *
 * Radix otherwise portals to `document.body`, outside a nested theme scope. The host has no box of
 * its own, so moving the portal here changes inheritance without changing the trigger's layout.
 */
export function PortalRoot(props: {
  readonly children: (container: HTMLElement | null) => ReactNode;
}): ReactElement {
  const [container, setContainer] = useState<HTMLElement | null>(null);
  return (
    <div ref={setContainer} style={{ display: 'contents' }}>
      {props.children(container)}
    </div>
  );
}
