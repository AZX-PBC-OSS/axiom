import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { useStudioCopy } from '../copy.js';
import { Button } from './Button.js';
import { IconButton } from './IconButton.js';
import { PortalRoot } from './PortalRoot.js';

export interface DialogProps {
  /** A single focusable element: Radix composes its opener behaviour onto it. */
  readonly trigger: ReactElement;
  readonly title: string;
  readonly description: string;
  readonly children?: ReactNode;
  readonly confirmLabel?: string;
  readonly cancelLabel?: string;
  readonly closeLabel?: string;
  readonly tone?: 'default' | 'danger';
  readonly onConfirm?: (() => void) | undefined;
}

/**
 * A modal with exactly one title, one description, a confirm/cancel pair and a named close
 * control. Radix traps focus, restores it to the trigger, closes on Escape and marks the rest of
 * the page inert; the kit only decides that the surface is token-rounded and separated by a hairline.
 */

export function Dialog({
  trigger,
  title,
  description,
  children,
  confirmLabel,
  cancelLabel,
  closeLabel,
  tone = 'default',
  onConfirm,
}: DialogProps): ReactElement {
  const copy = useStudioCopy();
  const resolvedConfirm = confirmLabel ?? copy.dialog.confirm;
  const resolvedCancel = cancelLabel ?? copy.dialog.cancel;
  const resolvedClose = closeLabel ?? copy.dialog.close;
  return (
    <PortalRoot>
      {(container) => (
        <DialogPrimitive.Root>
          <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger>
          <DialogPrimitive.Portal container={container ?? undefined}>
            <DialogPrimitive.Overlay className="ui-dialog-overlay" />
            <DialogPrimitive.Content className="ui-dialog-content" data-ui="dialog">
              <div className="ui-dialog-header">
                <DialogPrimitive.Title className="ui-dialog-title">{title}</DialogPrimitive.Title>
                <DialogPrimitive.Description className="ui-dialog-description">
                  {description}
                </DialogPrimitive.Description>
              </div>
              {children === undefined ? null : <div className="ui-dialog-body">{children}</div>}
              <div className="ui-dialog-actions">
                <DialogPrimitive.Close asChild>
                  <Button variant="secondary">{resolvedCancel}</Button>
                </DialogPrimitive.Close>
                <DialogPrimitive.Close asChild>
                  <Button
                    variant={tone === 'danger' ? 'danger' : 'primary'}
                    onClick={() => {
                      onConfirm?.();
                    }}
                  >
                    {resolvedConfirm}
                  </Button>
                </DialogPrimitive.Close>
              </div>
              <DialogPrimitive.Close asChild>
                <IconButton
                  className="ui-dialog-close"
                  label={resolvedClose}
                  icon={X}
                  variant="ghost"
                />
              </DialogPrimitive.Close>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
      )}
    </PortalRoot>
  );
}
