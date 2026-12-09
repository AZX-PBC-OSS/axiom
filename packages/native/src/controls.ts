import { createContext, useContext } from 'react';
import type { Context, ReactElement } from 'react';
import type {
  FieldError,
  FieldProps,
  RenderControlNode,
  RenderTranslate,
} from '@azx-pbc/axiom-react';
import type { Control, FieldOption, WireValue } from '@azx-pbc/axiom-runtime';
import type { ControlA11yProps } from './render/native.js';
import type { NativeTheme } from './theme.js';

/** The presentation hints a compiled field carries for a custom native control. */
export interface ControlConstraints {
  readonly minimum: number | string | undefined;
  readonly maximum: number | string | undefined;
  readonly step: number | string | undefined;
  readonly units: readonly string[] | undefined;
  readonly accept: readonly string[] | undefined;
  readonly minBytes: number | undefined;
  readonly maxBytes: number | undefined;
  readonly scale: number | undefined;
  readonly currency: string | undefined;
}

/**
 * The controlled props every custom native control slot receives.
 *
 * `<Control>` continues to paint the field wrapper, label, hint, deferral notice, and error banner;
 * the custom component owns only the interactive entry and receives both the full `field` binding
 * and the projected `a11y` and `theme` values needed to stay accessible and controlled.
 */
export interface ControlComponentProps {
  /** The render node describing this control (declaration, control hint, label, hints). */
  readonly node: RenderControlNode;
  /** The live binding state from `useField`, including value, setters, access, and visible errors. */
  readonly field: FieldProps;
  /** The document's message formatter, for translating option labels or custom UI copy. */
  readonly translate: RenderTranslate;
  /** Projected native accessibility props ready to spread onto an interactive component. */
  readonly a11y: ControlA11yProps;
  /** The active runtime theme tokens from `NativeThemeContext`. */
  readonly theme: NativeTheme;
  /** The submitted wire value, or `undefined` when absent or withheld. */
  readonly value: WireValue | undefined;
  /** Throwing write path bound to this field. */
  readonly setValue: (value: WireValue) => void;
  /**
   * Non-throwing write path: returns the engine outcome (`committed` or `refused`) instead of
   * throwing `WriteRefusedError`, so a custom control can inspect and display expected refusals.
   */
  readonly trySetValue: NonNullable<FieldProps['trySetValue']>;
  /** The first visible error for this control, when any is currently revealed. */
  readonly error: FieldError | undefined;
  readonly required: boolean;
  readonly disabled: boolean;
  readonly readOnly: boolean;
  readonly mayWrite: boolean;
  /** Declared static options when present on the field declaration. */
  readonly options: readonly FieldOption[] | undefined;
  /** Compiled presentation constraints for range, units, scale, currency, and media bounds. */
  readonly constraints: ControlConstraints;
}

/** A host component that replaces one default native control entry. */
export type ControlComponent = (props: ControlComponentProps) => ReactElement | null;

/** The slot map a host supplies to `RenderedForm`, `LayoutTree`, or `ControlComponentsContext`. */
export type ControlComponents = {
  readonly [K in Control | 'signature' | 'media']?: ControlComponent | undefined;
};

/** The map in force for the tree; absent means every control uses the adapter's default. */
export const ControlComponentsContext: Context<ControlComponents | undefined> = createContext<
  ControlComponents | undefined
>(undefined);

/** The control slot map currently in force, or `undefined` when the host supplies none. */
export function useControlComponents(): ControlComponents | undefined {
  return useContext(ControlComponentsContext);
}
