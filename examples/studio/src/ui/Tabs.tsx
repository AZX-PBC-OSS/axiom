import * as TabsPrimitive from '@radix-ui/react-tabs';
import type { LucideIcon } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import { Icon } from './Icon.js';
import { cx } from './shared.js';

export interface TabItem {
  readonly value: string;
  readonly label: string;
  readonly content: ReactNode;
  readonly icon?: LucideIcon | undefined;
  readonly disabled?: boolean;
  /**
   * Keep the panel mounted while another tab is active. Radix then marks it `hidden`, so it is
   * still out of the accessibility tree and out of layout, but the panel's own state — a source
   * buffer mid-edit — survives the tab switch.
   */
  readonly forceMount?: boolean;
}

export interface TabsProps {
  /** Names the tab list for assistive technology. */
  readonly label: string;
  readonly items: readonly TabItem[];
  readonly defaultValue?: string | undefined;
  readonly value?: string | undefined;
  readonly onValueChange?: ((value: string) => void) | undefined;
  readonly className?: string | undefined;
}

/**
 * A horizontal strip with a 2px active underline — no pill, no segmented control. Radix owns the
 * roving tab stop, ArrowLeft/ArrowRight, Home/End and the panel relationships, so the kit does not
 * re-implement keyboard focus and then drift from the ARIA tabs pattern.
 */

export function Tabs({
  label,
  items,
  defaultValue,
  value,
  onValueChange,
  className,
}: TabsProps): ReactElement {
  const firstValue = items[0]?.value;

  return (
    <TabsPrimitive.Root
      className={cx('ui-tabs', className)}
      defaultValue={defaultValue ?? firstValue}
      value={value}
      onValueChange={onValueChange}
      activationMode="automatic"
      data-ui="tabs"
    >
      <TabsPrimitive.List className="ui-tabs-list" aria-label={label}>
        {items.map((item) => (
          <TabsPrimitive.Trigger
            key={item.value}
            value={item.value}
            className="ui-tab"
            disabled={item.disabled === true}
          >
            {item.icon === undefined ? null : <Icon icon={item.icon} />}
            {item.label}
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
      {items.map((item) => (
        <TabsPrimitive.Content
          key={item.value}
          value={item.value}
          className="ui-tabs-content"
          forceMount={item.forceMount === true ? true : undefined}
        >
          {item.content}
        </TabsPrimitive.Content>
      ))}
    </TabsPrimitive.Root>
  );
}
