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
      /**
       * The entry's own identity, which its checked state is held against.
       *
       * A caller may reorder or insert entries between renders: a label may be localized and a
       * position is only a position, so neither can carry state from one entry to another.
       */
      readonly id: string;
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
  /**
   * The checks this menu has adopted, by entry id.
   *
   * An id with no entry here still reads as the entry's own `defaultChecked`, so an entry a host
   * inserts after the menu mounted starts from its declared state instead of from a neighbour's.
   */
  const [checkedItems, setCheckedItems] = useState<Readonly<Record<string, boolean>>>({});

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
                // A checkbox is keyed by the identity its state is held against; the other kinds
                // hold no state, so their position is the only identity they have.
                const key =
                  entry.kind === 'checkbox' ? `checkbox-${entry.id}` : `${entry.kind}-${index}`;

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
                      checked={checkedItems[entry.id] ?? entry.defaultChecked === true}
                      onCheckedChange={(checked) => {
                        setCheckedItems((current) => ({ ...current, [entry.id]: checked }));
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
