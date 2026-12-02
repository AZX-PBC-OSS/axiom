import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, MoreHorizontal } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ReactElement } from 'react';
import { useState } from 'react';
import type { ButtonVariant } from './Button.js';
import { Button } from './Button.js';
import { Icon } from './Icon.js';
import { IconButton } from './IconButton.js';
import { PortalRoot } from './PortalRoot.js';
import { cx } from './shared.js';

export type MenuEntry =
  | {
      readonly kind: 'item';
      readonly label: string;
      readonly icon?: LucideIcon | undefined;
      readonly shortcut?: string | undefined;
      readonly disabled?: boolean;
      readonly tone?: 'default' | 'danger';
      readonly onSelect?: (() => void) | undefined;
    }
  | { readonly kind: 'separator' }
  | { readonly kind: 'label'; readonly label: string }
  | {
      readonly kind: 'checkbox';
      readonly label: string;
      readonly defaultChecked?: boolean;
      readonly disabled?: boolean;
      readonly onCheckedChange?: ((checked: boolean | 'indeterminate') => void) | undefined;
    };

type MenuCheckboxEntry = Extract<MenuEntry, { readonly kind: 'checkbox' }>;

/**
 * Radix's CheckboxItem is controlled-only: `defaultChecked` would reach the DOM as an ignored
 * attribute and the tick would never appear. Menu owns the adopted state so an unchecked item
 * stays unchecked when the portal closes and the menu is opened again; the caller's
 * `onCheckedChange` still observes every change.
 */
function MenuCheckbox({
  entry,
  checked,
  onCheckedChange,
}: {
  readonly entry: MenuCheckboxEntry;
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}): ReactElement {
  return (
    <DropdownMenu.CheckboxItem
      className="ui-menu-item"
      checked={checked}
      disabled={entry.disabled === true}
      onCheckedChange={(next) => {
        onCheckedChange(next);
        entry.onCheckedChange?.(next);
      }}
    >
      <span className="ui-menu-indicator" aria-hidden="true">
        <DropdownMenu.ItemIndicator>✓</DropdownMenu.ItemIndicator>
      </span>
      {entry.label}
    </DropdownMenu.CheckboxItem>
  );
}

export interface MenuProps {
  /** The trigger's visible label and the menu's default accessible name. */
  readonly label: string;
  /** Optional accessible name when multiple triggers share a visible label. */
  readonly accessibleLabel?: string | undefined;
  readonly items: readonly MenuEntry[];
  readonly variant?: ButtonVariant;
  readonly icon?: LucideIcon | undefined;
  /**
   * An icon-only trigger with no visible text. `label` becomes the trigger's accessible name and
   * `icon` its glyph; the menu opens exactly as the labelled trigger does.
   */
  readonly iconOnly?: boolean;
  readonly align?: 'start' | 'center' | 'end';
  readonly className?: string | undefined;
}

/**
 * The row-actions menu. Enter or Space on the trigger opens it, the arrow keys move between items,
 * Escape closes it and Radix returns focus to the trigger. The kit only supplies the token-rounded
 * surface and the hairline separator.
 */

export function Menu({
  label,
  accessibleLabel,
  items,
  variant = 'secondary',
  icon,
  iconOnly = false,
  align = 'end',
  className,
}: MenuProps): ReactElement {
  // Keyed by list position, which survives a host localizing an entry's visible label; the label
  // itself does not. A caller that reorders or inserts entries moves the checked state with them,
  // so `items` must keep its order and length for the life of the menu.
  const [checkedItems, setCheckedItems] = useState<Readonly<Record<number, boolean>>>(() =>
    Object.fromEntries(
      items.map((entry, index) => [
        index,
        entry.kind === 'checkbox' && entry.defaultChecked === true,
      ]),
    ),
  );

  return (
    <PortalRoot>
      {(container) => (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            {iconOnly ? (
              <IconButton
                label={accessibleLabel ?? label}
                icon={icon ?? MoreHorizontal}
                variant={variant}
                className={cx('ui-menu-trigger', className)}
                data-ui="menu-trigger"
              />
            ) : (
              <Button
                variant={variant}
                className={cx('ui-menu-trigger', className)}
                leadingIcon={icon}
                data-ui="menu-trigger"
                aria-label={accessibleLabel ?? label}
              >
                {label}
                <Icon icon={ChevronDown} />
              </Button>
            )}
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal container={container ?? undefined}>
            <DropdownMenu.Content className="ui-menu-content" align={align} sideOffset={4}>
              {items.map((entry, index) => {
                const key = `${entry.kind}-${index}`;

                if (entry.kind === 'separator') {
                  return <DropdownMenu.Separator key={key} className="ui-menu-separator" />;
                }

                if (entry.kind === 'label') {
                  return (
                    <DropdownMenu.Label key={key} className="ui-menu-label">
                      {entry.label}
                    </DropdownMenu.Label>
                  );
                }

                if (entry.kind === 'checkbox') {
                  return (
                    <MenuCheckbox
                      key={key}
                      entry={entry}
                      checked={checkedItems[index] === true}
                      onCheckedChange={(checked) => {
                        setCheckedItems((current) => ({ ...current, [index]: checked }));
                      }}
                    />
                  );
                }

                return (
                  <DropdownMenu.Item
                    key={key}
                    className={cx(
                      'ui-menu-item',
                      entry.tone === 'danger' ? 'ui-menu-item--danger' : false,
                    )}
                    disabled={entry.disabled === true}
                    onSelect={entry.onSelect}
                  >
                    {entry.icon === undefined ? null : <Icon icon={entry.icon} />}
                    {entry.label}
                    {entry.shortcut === undefined ? null : (
                      <span className="ui-menu-item__shortcut">{entry.shortcut}</span>
                    )}
                  </DropdownMenu.Item>
                );
              })}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      )}
    </PortalRoot>
  );
}
