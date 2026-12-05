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
  /**
   * Wraps the panels in one focusable region after the tab strip. A page whose panels change with
   * the tab names this region from a skip link: a panel's own id belongs to the tabs library, and
   * the panel a reader wants is the one the current tab paints.
   */
  readonly panelRegion?: { readonly id: string; readonly label: string } | undefined;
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
  panelRegion,
}: TabsProps): ReactElement {
  const firstValue = items[0]?.value;

  const panels = items.map((item) => (
    <TabsPrimitive.Content
      key={item.value}
      value={item.value}
      className="ui-tabs-content"
      forceMount={item.forceMount === true ? true : undefined}
    >
      {item.content}
    </TabsPrimitive.Content>
  ));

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
      {panelRegion === undefined ? (
        panels
      ) : (
        <div
          className="ui-tabs-region"
          id={panelRegion.id}
          role="region"
          aria-label={panelRegion.label}
          tabIndex={-1}
        >
          {panels}
        </div>
      )}
    </TabsPrimitive.Root>
  );
}
