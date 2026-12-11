/**
 * What every Native field control shares: the theme-derived stylesheet, the accessibility relation
 * props, the form's focus registration, the guarded write, the read-only value, and the error list.
 *
 * A control that paints its own affordance reads these rather than restating them, so the device
 * states one touch target, one refusal path and one error relation for every field family.
 */

import { renderDisplayText, renderFieldText } from '@azx-pbc/axiom-react';
import type { FieldProps } from '@azx-pbc/axiom-react';
import { AxiomError, WriteRefusedError } from '@azx-pbc/axiom-runtime';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useCallback, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import type { ImageStyle, TextStyle, ViewStyle } from 'react-native';
import { useHostCopy } from '../copy.js';
import { useHostValueDisplay } from '../display.js';
import { useInputChain } from '../input-chain.js';
import type { InputChainTarget } from '../input-chain.js';
import { canFocusView, focusableHandle } from '../render/focus.js';
import type { NativeNodeProps } from '../render/native.js';
import type { NativeTheme } from '../theme.js';

/**
 * A ref callback that registers one mounted affordance with the form's focus chain.
 *
 * An instance the platform cannot move accessibility focus to is registered as absent rather than
 * as itself, so a later Enter or summary shortcut never targets a handle the bridge cannot address.
 */
export function useFocusableRef(
  setInputRef: (target: InputChainTarget | null) => void,
): (instance: object | null) => void {
  return useCallback(
    (instance: object | null): void => {
      setInputRef(
        instance === null || !canFocusView(Platform.OS)
          ? null
          : focusableHandle(instance, Platform.OS),
      );
    },
    [setInputRef],
  );
}

/** Registers a non-text interactive control with the form's focus registry where the platform can move focus. */
export function useFocusableControl(
  fieldId: string,
  rowKey?: string | number,
  subOrder?: number,
): (instance: object | null) => void {
  const { setInputRef } = useInputChain(fieldId, rowKey, subOrder);
  return useFocusableRef(setInputRef);
}

/** Joins non-empty hint or id-list fragments with a single space, or returns `undefined`. */
export function joinTokens(...parts: readonly (string | undefined)[]): string | undefined {
  const present = parts.filter((part): part is string => part !== undefined && part !== '');
  return present.length === 0 ? undefined : present.join(' ');
}

/** Shared accessibility relation props passed from `Entry` to each interactive affordance. */
export interface EntryA11y {
  readonly props: NativeNodeProps;
  readonly errorHint?: string;
  readonly describedBy?: string;
  readonly invalid?: boolean;
}

/** One resolved visible error item rendered under a control. */
export interface ResolvedErrorItem {
  readonly key: string;
  readonly text: string;
}

/**
 * The write one affordance may make, and the refusal it paints.
 *
 * A binding refuses a write it cannot accept by throwing (`WriteRefusedError`, or an `AxiomError`
 * for a structural refusal), and a platform affordance can still dispatch a change after being
 * painted disabled. Passing the guarded write rather than the raw setter keeps a refusal out of an
 * event handler, where no component can paint it, and puts the sentence beside the control.
 */
export interface WriteGuard {
  readonly write: (value: WireValue) => void;
  readonly guard: (action: () => void) => void;
  readonly refusal: string | undefined;
}

interface WriteRefusalState {
  readonly key: string;
  readonly writer: FieldProps['setValue'];
  readonly sentence: string;
}

export function useWriteGuard(field: FieldProps, label: string): WriteGuard {
  const copy = useHostCopy();
  const [held, setHeld] = useState<WriteRefusalState | undefined>(undefined);
  // Scope refusal state to the control's mounted identity and session writer so `handle.reset()`
  // or a rebind retires any earlier refusal immediately without an effect-driven extra render,
  // while an in-place natural-key rename leaves the sentence where the reader is looking.
  const refusal =
    held !== undefined && held.key === field.renderKey && held.writer === field.setValue
      ? held.sentence
      : undefined;
  const recordRefusal = (sentence: string): void => {
    setHeld({ key: field.renderKey, writer: field.setValue, sentence });
  };
  const report = (error: unknown): void => {
    if (error instanceof WriteRefusedError) {
      recordRefusal(
        error.code === 'INVALID_VALUE'
          ? copy.invalidValue(label)
          : copy.notEditable(label, field.access),
      );
      return;
    }
    if (error instanceof AxiomError) {
      recordRefusal(error.message);
      return;
    }
    throw error;
  };
  const guard = (action: () => void): void => {
    try {
      action();
      setHeld(undefined);
    } catch (error) {
      report(error);
    }
  };
  const write = (value: WireValue): void => {
    if (!field.mayWrite) return;
    guard(() => field.setValue(value));
  };
  return { write, guard, refusal };
}

/** A wire value read as text, for a control the device does not write from its own domain. */
export function ReadOnlyValue({
  field,
  styles,
}: {
  readonly field: FieldProps;
  readonly styles: FieldStyles;
}): ReactElement {
  const display = useHostValueDisplay();
  // Compose the provider with the copy catalogue here as well as in option labels: `field.text`
  // alone would skip the catalogue whenever a custom provider port declines a value.
  const text = renderDisplayText(renderFieldText(field, display), field.withheld);
  return (
    <Text style={styles.body} accessibilityLabel={text}>
      {text}
    </Text>
  );
}

/** The failures a binding announced, in the artifact's order and the selected locale. */
export function Errors({
  errorId,
  items,
  styles,
}: {
  readonly errorId: string;
  readonly items: readonly ResolvedErrorItem[];
  readonly styles: FieldStyles;
}): ReactElement {
  return (
    <View nativeID={errorId} accessibilityLiveRegion="polite">
      {items.map((item) => (
        <Text key={item.key} style={styles.danger}>
          {item.text}
        </Text>
      ))}
    </View>
  );
}

function createFieldStyles(activeTheme: NativeTheme): FieldStyles {
  return StyleSheet.create({
    control: { gap: activeTheme.space.tight, marginBottom: activeTheme.space.medium },
    label: {
      fontSize: activeTheme.text.label,
      fontWeight: activeTheme.weight.semibold,
      color: activeTheme.color.ink,
    },
    body: { fontSize: activeTheme.text.body, color: activeTheme.color.ink },
    description: {
      fontStyle: 'italic',
      color: activeTheme.color.muted,
      fontSize: activeTheme.text.caption,
    },
    danger: { color: activeTheme.color.danger, fontSize: activeTheme.text.caption },
    input: {
      minHeight: activeTheme.size.target,
      paddingHorizontal: activeTheme.space.small,
      paddingVertical: activeTheme.space.tight,
      borderWidth: 1,
      borderColor: activeTheme.color.border,
      borderRadius: activeTheme.radius.chip,
      backgroundColor: activeTheme.color.surface,
      color: activeTheme.color.ink,
      fontSize: activeTheme.text.body,
    },
    row: { flexDirection: 'row', flexWrap: 'wrap', gap: activeTheme.space.small },
    // A switch's platform track is shorter than a fingertip on iOS, so the control's own box
    // carries the theme's target size and the platform draws its track inside it.
    toggle: { minHeight: activeTheme.size.target, minWidth: activeTheme.size.target },
    stack: { gap: activeTheme.space.tight },
    // Every chip shares one floor: a pressable smaller than the target size in both dimensions is
    // a mis-tap on a phone, and the unit chips below ride the same two styles.
    option: {
      paddingHorizontal: activeTheme.space.medium,
      paddingVertical: activeTheme.space.tight,
      minHeight: activeTheme.size.target,
      minWidth: activeTheme.size.target,
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: activeTheme.color.border,
      borderRadius: activeTheme.radius.chip,
      backgroundColor: activeTheme.color.surface,
    },
    selected: {
      paddingHorizontal: activeTheme.space.medium,
      paddingVertical: activeTheme.space.tight,
      minHeight: activeTheme.size.target,
      minWidth: activeTheme.size.target,
      justifyContent: 'center',
      borderWidth: 2,
      borderColor: activeTheme.color.accent,
      borderRadius: activeTheme.radius.chip,
      backgroundColor: activeTheme.color.surface,
    },
    // The currency beside a money entry, aligned with the input it names the unit of.
    currency: {
      alignSelf: 'center',
      color: activeTheme.color.muted,
      fontSize: activeTheme.text.body,
    },
    // A captured image's thumbnail: a square at the touch-size floor, so a preview is never
    // smaller than the smallest thing the rest of a row expects a fingertip to hit.
    preview: {
      width: activeTheme.size.target,
      height: activeTheme.size.target,
      borderRadius: activeTheme.radius.chip,
      borderWidth: 1,
      borderColor: activeTheme.color.border,
    },
  });
}

/**
 * One entry per style a field control paints with, derived from the active theme.
 *
 * Stated as a named type rather than inferred from `StyleSheet.create`, because every field family
 * annotates its `styles` prop with it and a published declaration surface may not depend on a
 * call's inference.
 */
export interface FieldStyles {
  readonly control: ViewStyle;
  readonly label: TextStyle;
  readonly body: TextStyle;
  readonly description: TextStyle;
  readonly danger: TextStyle;
  readonly input: TextStyle;
  readonly row: ViewStyle;
  readonly toggle: ViewStyle;
  readonly stack: ViewStyle;
  readonly option: ViewStyle;
  readonly selected: ViewStyle;
  readonly currency: TextStyle;
  readonly preview: ImageStyle;
}

const FIELD_STYLES = new WeakMap<NativeTheme, FieldStyles>();

export function fieldStylesFor(activeTheme: NativeTheme): FieldStyles {
  const cached = FIELD_STYLES.get(activeTheme);
  if (cached !== undefined) return cached;
  const created = createFieldStyles(activeTheme);
  FIELD_STYLES.set(activeTheme, created);
  return created;
}
