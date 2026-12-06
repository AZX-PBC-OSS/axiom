import {
  renderDisplayText,
  renderFieldText,
  renderValueText,
  useAsyncOptions,
  useBindingAttempt,
  useBufferedInput,
  useField,
  useFieldArray,
  useFields,
  useForm,
  useUnaddressedRowKeys,
} from '@azx-pbc/axiom-react';
import type {
  BufferedFormat,
  BufferRefusalReason,
  FieldArray,
  FieldProps,
  RenderControlNode,
  RenderTranslate,
  UnaddressedRowKeys,
  ValueDisplay,
} from '@azx-pbc/axiom-react';
import {
  AxiomDecimal,
  AxiomError,
  COUNTRY_CODE_PATTERN,
  DECIMAL_TEXT_PATTERN,
  TIME_PATTERN,
  WriteRefusedError,
  asDecimalString,
  assertNever,
  canonicalDecimal,
  canonicalizeRestricted,
  compareDecimalTexts,
  formatClockTime,
  isRecord,
  mediaAcceptMatches,
  optionCodeValue,
  parseClockTime,
  parseInstant,
  sameWireValue,
  tryParsePlainDate,
} from '@azx-pbc/axiom-runtime';
import type { CompiledField, OptionItem, WireRecord, WireValue } from '@azx-pbc/axiom-runtime';
import type { ReactElement } from 'react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { PressableInstance } from 'react-native';
import { useControlComponents } from './controls.js';
import { paintsStaticValue } from './field-editability.js';
import { useInputChain } from './input-chain.js';
import type { InputChainTarget } from './input-chain.js';
import { focusTarget } from './render/focus.js';
import { controlA11yProps, toNativeProps } from './render/native.js';
import type { NativeNodeProps } from './render/native.js';
import { useNativeTheme } from './theme.js';
import type { NativeTheme } from './theme.js';
import { useHostCopy } from './copy.js';
import type { BufferParams, ExtraBufferReason, HostCopy } from './copy.js';
import { useHostValueDisplay } from './display.js';
import { useHostActions } from './host.js';
import type {
  BarcodeScanRequest,
  HostActions,
  HostPositionResult,
  MediaCaptureRequest,
  PositionCaptureRequest,
  SignatureCaptureRequest,
} from './host.js';

/**
 * One control, painted with React Native primitives.
 *
 * The declared control picks the affordance and the projector supplies the accessibility props,
 * so this file holds layout and touch handling only. A control whose value the device cannot
 * write from the domain it holds is printed as text rather than given a text box that would write
 * a wire shape the contract refuses.
 */

type ControlPlan =
  | { readonly family: 'buffered'; readonly format: BufferedFormat }
  | { readonly family: 'temporal'; readonly kind: 'time' | 'instant' }
  | { readonly family: 'text' }
  | { readonly family: 'secure' }
  | { readonly family: 'quantity' }
  | { readonly family: 'boolean' }
  | { readonly family: 'boolean-choice' }
  | { readonly family: 'choice' }
  | { readonly family: 'list' }
  | { readonly family: 'rank' }
  | { readonly family: 'signature' }
  | { readonly family: 'media' }
  | { readonly family: 'barcode' }
  | { readonly family: 'position' }
  | { readonly family: 'duration' }
  | { readonly family: 'address' };

/**
 * The control-to-affordance table, keyed by the hint and the primitive together.
 *
 * The hint alone is not enough: the wire refuses a value of another shape, and the harness has
 * no way to turn that refusal into a stored value. A hint the compiler admits on a primitive it
 * cannot write — a `checkbox` on a string, a `select` on a boolean — therefore falls back to the
 * primitive's own entry, exactly as the Web adapter does.
 */
function planOf(node: RenderControlNode): ControlPlan {
  const { primitive } = node.declaration;
  switch (node.control) {
    case 'percentage':
      return primitive === 'integer'
        ? { family: 'buffered', format: { kind: 'integer' } }
        : { family: 'buffered', format: { kind: 'decimal' } };
    case 'checkbox':
    case 'switch':
      // A checkbox writes a JSON boolean. A string field carrying the hint keeps a text entry.
      return primitive === 'boolean' ? { family: 'boolean' } : { family: 'text' };
    case 'select':
    case 'radio':
    case 'combobox':
      // The compiler states a boolean's two codes as `"true"` and `"false"`; the entry converts
      // the chosen code back to the JSON boolean the wire holds.
      return primitive === 'boolean' ? { family: 'boolean-choice' } : { family: 'choice' };
    case 'rating':
    case 'likert':
    case 'timeslot':
      return { family: 'choice' };
    case 'text':
    case 'textarea':
    case 'email':
    case 'url':
      return { family: 'text' };
    case 'datetime':
      return primitive === 'instant' ? { family: 'temporal', kind: 'instant' } : { family: 'text' };
    case 'barcode':
      // A barcode is manual text entry plus the host's scan action. The value is the string the
      // scanner decoded or the reader typed, so the hint never changes the entry's domain.
      return { family: 'barcode' };
    case 'password':
      return { family: 'secure' };
    case 'phone':
      // A control hint implies no validation (`MODEL-3.1.3`). A national spelling such as
      // `(415) 555-0123` writes the raw string; `is_phone` is the optional canonical check.
      return { family: 'text' };
    case 'integer':
      return { family: 'buffered', format: { kind: 'integer' } };
    case 'decimal':
      return { family: 'buffered', format: { kind: 'decimal' } };
    case 'money':
      return { family: 'buffered', format: { kind: 'money' } };
    case 'quantity':
      return { family: 'quantity' };
    case 'slider':
      return {
        family: 'buffered',
        format: { kind: primitive === 'decimal' ? 'decimal' : 'integer' },
      };
    case 'date':
      return { family: 'buffered', format: { kind: 'date' } };
    case 'time':
      return primitive === 'time' ? { family: 'temporal', kind: 'time' } : { family: 'text' };
    case 'duration':
      return { family: 'duration' };
    case 'address':
      return { family: 'address' };
    case 'media_capture':
      return { family: 'media' };
    case 'map':
      return { family: 'position' };
    case 'signature_capture':
      return { family: 'signature' };
    case 'multiselect':
    case 'tags':
      return primitive === 'array' && node.declaration.items?.primitive === 'media_ref'
        ? { family: 'media' }
        : { family: 'list' };
    case 'rank':
      return { family: 'rank' };
    default:
      return assertNeverControl(node.control);
  }
}

/** A union arm the compiler proves unreachable. */
function assertNeverControl(value: never): never {
  throw new Error(`unreachable control: ${JSON.stringify(value)}`);
}

/** Wraps any mounted native control ref so `ErrorSummary` can focus it on Web and iOS. */
function focusableHandle(instance: object): InputChainTarget {
  return {
    focus: (): void => {
      const nativeFocus = Reflect.get(instance, 'focus');
      if (typeof nativeFocus === 'function') {
        Reflect.apply(nativeFocus, instance, []);
        return;
      }
      focusTarget(instance, Platform.OS);
    },
    blur: (): void => {
      const nativeBlur = Reflect.get(instance, 'blur');
      if (typeof nativeBlur === 'function') Reflect.apply(nativeBlur, instance, []);
    },
  };
}

/** Registers a non-text interactive control with the form's focus registry. */
function useFocusableControl(
  fieldId: string,
  rowKey?: string | number,
  subOrder?: number,
): (instance: object | null) => void {
  const { setInputRef } = useInputChain(fieldId, rowKey, subOrder);
  return useCallback(
    (instance: object | null): void => {
      setInputRef(instance === null ? null : focusableHandle(instance));
    },
    [setInputRef],
  );
}

/** Localized unavailability reason for a host-supplied option item whose `available === false`. */
function hostItemUnavailableReason(
  item: OptionItem,
  label: string,
  translate: RenderTranslate,
  copy: HostCopy,
): string | undefined {
  if (item.available !== false) return undefined;
  return item.unavailableMessageKey !== undefined
    ? translate(item.unavailableMessageKey, item.unavailableParams)
    : copy.unavailableOption(label);
}

/** Invokes `pages.search` outside component bodies so React Compiler compiles with zero bailouts. */
function trySearchOptions(search: (query: string) => void, query: string): boolean {
  try {
    search(query);
    return true;
  } catch {
    return false;
  }
}

/** Prefix-first case-insensitive filtering over option labels and codes for combobox search. */
function filterOptionsByQuery<T>(
  items: readonly T[],
  query: string,
  labelOf: (item: T) => string,
  codeOf: (item: T) => string,
): readonly T[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return items;
  const prefix: T[] = [];
  const contains: T[] = [];
  for (const item of items) {
    const label = labelOf(item).toLowerCase();
    const code = codeOf(item).toLowerCase();
    if (label.startsWith(needle) || code.startsWith(needle)) {
      prefix.push(item);
    } else if (label.includes(needle) || code.includes(needle)) {
      contains.push(item);
    }
  }
  return [...prefix, ...contains];
}

/** Joins non-empty hint or id-list fragments with a single space, or returns `undefined`. */
function joinTokens(...parts: readonly (string | undefined)[]): string | undefined {
  const present = parts.filter((part): part is string => part !== undefined && part !== '');
  return present.length === 0 ? undefined : present.join(' ');
}

/** Shared accessibility relation props passed from `Entry` to each interactive affordance. */
interface EntryA11y {
  readonly props: NativeNodeProps;
  readonly errorHint?: string;
  readonly describedBy?: string;
  readonly invalid?: boolean;
}

/** One resolved visible error item rendered under a control. */
interface ResolvedErrorItem {
  readonly key: string;
  readonly text: string;
}

/** One control, bound to its session binding. */
export function Control({
  node,
  rowKey,
  rowName,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly rowKey?: string | number | undefined;
  /** The enclosing row's reader-authored name; assigned row keys stay internal. */
  readonly rowName?: string | undefined;
  readonly translate: RenderTranslate;
}): ReactElement {
  const field = useField(node.fieldId, rowKey);
  const activeTheme = useNativeTheme();
  const styles = fieldStylesFor(activeTheme);
  const components = useControlComponents();
  const plan = planOf(node);
  const copy = useHostCopy();
  const label = translate(field.descriptor.labelKey ?? field.fieldId);
  const visibleErrors = visibleErrorsOf(field);
  const errorItems: readonly ResolvedErrorItem[] = visibleErrors.flatMap((error) => {
    const text = errorTextOf(error, label, translate, copy, rowName);
    return text === undefined ? [] : [{ key: errorKeyOf(error), text }];
  });
  const errorHint =
    errorItems.length === 0 ? undefined : errorItems.map((item) => item.text).join(' ');
  // The deferral sentence explains why an empty control is not an unanswered one. Native screen
  // readers read it from the hint; react-native-web also resolves the description relation.
  const deferredText = field.withheld ? copy.deferredValue() : undefined;
  const controlHint = joinTokens(errorHint, deferredText);
  const deferredId = `${field.a11y.controlId}-deferred`;
  const describedBy = joinTokens(
    node.description === undefined ? undefined : field.a11y.descriptionId,
    errorItems.length === 0 ? undefined : field.a11y.errorId,
    field.withheld ? deferredId : undefined,
  );
  // `media_ref` and `media_ref[]` fields route to `components.media` (or `media_capture`) before
  // generic `tags`/`multiselect`, and `signature_ref` routes to `components.signature` (or
  // `signature_capture`) before a generic control fallback.
  const isMedia =
    node.declaration.primitive === 'media_ref' ||
    (node.declaration.primitive === 'array' && node.declaration.items?.primitive === 'media_ref');
  const Custom =
    node.declaration.primitive === 'signature_ref'
      ? (components?.signature_capture ?? components?.signature ?? components?.[node.control])
      : isMedia
        ? (components?.media_capture ?? components?.media ?? components?.[node.control])
        : components?.[node.control];
  // A custom slot stands in for the default entry, so computed, masked, and refused `write_only`
  // states bypass it just as they bypass the entry.
  const canCustom = Custom !== undefined && !paintsStaticValue(field);
  const customA11y = canCustom
    ? controlA11yProps(toNativeProps(node, field, copy.requiredMarker()), {
        ...(controlHint === undefined ? {} : { errorHint: controlHint }),
        ...(describedBy === undefined ? {} : { describedBy }),
      })
    : undefined;
  return (
    <View style={styles.control} testID={`control:${node.fieldId}:${String(rowKey ?? '')}`}>
      <Text style={styles.label}>
        {node.label}
        {field.a11y.required ? ' *' : ''}
      </Text>
      {canCustom && Custom !== undefined && customA11y !== undefined ? (
        <Custom
          node={node}
          field={field}
          translate={translate}
          a11y={customA11y}
          theme={activeTheme}
          value={field.value}
          setValue={field.setValue}
          trySetValue={field.trySetValue}
          error={visibleErrors[0]}
          required={field.a11y.required}
          disabled={field.disabled}
          readOnly={field.readOnly}
          mayWrite={field.mayWrite}
          options={node.declaration.options}
          constraints={{
            minimum: node.declaration.minimum,
            maximum: node.declaration.maximum,
            step: node.declaration.step,
            units: node.declaration.units,
            accept: node.declaration.accept,
            minBytes: node.declaration.minBytes,
            maxBytes: node.declaration.maxBytes,
            scale: node.declaration.scale,
            currency: node.declaration.currency,
          }}
        />
      ) : (
        <Entry
          node={node}
          field={field}
          plan={plan}
          styles={styles}
          activeTheme={activeTheme}
          {...(rowKey === undefined ? {} : { rowKey })}
          {...(controlHint === undefined ? {} : { errorHint: controlHint })}
          {...(describedBy === undefined ? {} : { describedBy })}
          translate={translate}
        />
      )}
      {node.description === undefined ? null : (
        <Text
          style={styles.description}
          {...(field.a11y.descriptionId === undefined
            ? {}
            : { nativeID: field.a11y.descriptionId })}
        >
          {node.description}
        </Text>
      )}
      {deferredText === undefined ? null : (
        <Text style={styles.description} nativeID={deferredId}>
          {deferredText}
        </Text>
      )}
      {errorItems.length > 0 ? (
        <Errors errorId={field.a11y.errorId} items={errorItems} styles={styles} />
      ) : null}
    </View>
  );
}

/**
 * The write one affordance may make, and the refusal it paints.
 *
 * A binding refuses a write it cannot accept by throwing (`WriteRefusedError`, or an `AxiomError`
 * for a structural refusal), and a platform affordance can still dispatch a change after being
 * painted disabled. Passing the guarded write rather than the raw setter keeps a refusal out of an
 * event handler, where no component can paint it, and puts the sentence beside the control.
 */
interface WriteGuard {
  readonly write: (value: WireValue) => void;
  readonly guard: (action: () => void) => void;
  readonly refusal: string | undefined;
}

interface WriteRefusalState {
  readonly key: string;
  readonly writer: FieldProps['setValue'];
  readonly sentence: string;
}

function useWriteGuard(field: FieldProps, label: string): WriteGuard {
  const copy = useHostCopy();
  const [held, setHeld] = useState<WriteRefusalState | undefined>(undefined);
  // Scope refusal state to the binding and session writer so `handle.reset()` or a rebind retires
  // any earlier refusal immediately without needing an effect-driven extra render.
  const refusal =
    held !== undefined && held.key === field.bindingKey && held.writer === field.setValue
      ? held.sentence
      : undefined;
  const recordRefusal = (sentence: string): void => {
    setHeld({ key: field.bindingKey, writer: field.setValue, sentence });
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
function ReadOnlyValue({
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

function Entry({
  node,
  field,
  plan,
  styles,
  activeTheme,
  rowKey,
  errorHint,
  describedBy,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly plan: ControlPlan;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
  readonly errorHint?: string;
  readonly describedBy?: string;
  readonly translate: RenderTranslate;
}): ReactElement {
  const copy = useHostCopy();
  const props = toNativeProps(node, field, copy.requiredMarker());
  const label = translate(field.descriptor.labelKey ?? field.fieldId);
  const { write, guard, refusal } = useWriteGuard(field, label);
  const { setInputRef, focusNext } = useInputChain(node.fieldId, rowKey);
  const setSwitchRef = useCallback(
    (instance: object | null): void => {
      setInputRef(instance === null ? null : focusableHandle(instance));
    },
    [setInputRef],
  );
  // A static value is read, not written: a writer owns a computed one, a mask leaves only the
  // host stand-in, and a stored `write_only` value stays text while the access answer refuses the
  // write. A `write_only` binding the reader may write keeps its empty control and the deferral
  // sentence beside it, so a blind value can be submitted without either reading the stored one.
  if (paintsStaticValue(field)) return <ReadOnlyValue field={field} styles={styles} />;
  const refusalId = refusal === undefined ? undefined : `${field.a11y.errorId}-refusal`;
  const combinedHint = joinTokens(errorHint, refusal);
  const combinedDescribedBy = joinTokens(describedBy, refusalId);
  const a11y: EntryA11y = {
    props,
    ...(combinedHint === undefined ? {} : { errorHint: combinedHint }),
    ...(combinedDescribedBy === undefined ? {} : { describedBy: combinedDescribedBy }),
    ...(refusal === undefined ? {} : { invalid: true }),
  };
  const controlA11y = controlA11yProps(props, a11y);
  const body = ((): ReactElement => {
    switch (plan.family) {
      case 'buffered':
        if (field.readOnly && node.control === 'slider')
          return <ReadOnlyValue field={field} styles={styles} />;
        return (
          <BufferedEntry
            node={node}
            field={field}
            a11y={a11y}
            guard={guard}
            styles={styles}
            activeTheme={activeTheme}
            {...(rowKey === undefined ? {} : { rowKey })}
            format={plan.format}
          />
        );
      case 'temporal':
        return (
          <TemporalEntry
            node={node}
            field={field}
            a11y={a11y}
            write={write}
            styles={styles}
            activeTheme={activeTheme}
            {...(rowKey === undefined ? {} : { rowKey })}
            kind={plan.kind}
          />
        );
      case 'text':
        return (
          <TextInput
            {...controlA11y}
            style={styles.input}
            placeholderTextColor={activeTheme.color.muted}
            // A read-only binding stays focusable and copyable, but accepts no text. `mayWrite`
            // includes access, visibility and every enabled rule; rule-enabled alone would leave
            // a redacted read-only input editable.
            editable={field.mayWrite}
            keyboardType={node.hints.native.keyboardType}
            textContentType={node.hints.native.textContentType}
            autoCapitalize={node.hints.native.autoCapitalize}
            {...(node.placeholder === undefined ? {} : { placeholder: node.placeholder })}
            value={typeof field.value === 'string' ? field.value : field.text}
            onChangeText={(text) => write(text === '' ? null : text)}
            onBlur={field.onBlur}
            multiline={node.control === 'textarea'}
            returnKeyType={node.control === 'textarea' ? 'default' : 'next'}
            {...(node.control === 'textarea'
              ? {}
              : { blurOnSubmit: false, onSubmitEditing: () => focusNext() })}
            ref={setInputRef}
          />
        );
      case 'secure':
        return (
          <TextInput
            {...controlA11y}
            style={styles.input}
            placeholderTextColor={activeTheme.color.muted}
            editable={field.mayWrite}
            secureTextEntry
            textContentType="password"
            autoCapitalize="none"
            autoCorrect={false}
            {...(node.placeholder === undefined ? {} : { placeholder: node.placeholder })}
            value={typeof field.value === 'string' ? field.value : ''}
            onChangeText={(text) => write(text === '' ? null : text)}
            onBlur={field.onBlur}
            returnKeyType="next"
            blurOnSubmit={false}
            onSubmitEditing={() => focusNext()}
            ref={setInputRef}
          />
        );
      case 'quantity':
        if (field.readOnly) return <ReadOnlyValue field={field} styles={styles} />;
        return (
          <QuantityEntry
            node={node}
            field={field}
            a11y={a11y}
            write={write}
            styles={styles}
            activeTheme={activeTheme}
            {...(rowKey === undefined ? {} : { rowKey })}
          />
        );
      case 'boolean':
        if (field.readOnly) return <ReadOnlyValue field={field} styles={styles} />;
        return (
          <Switch
            {...controlA11y}
            ref={setSwitchRef}
            accessibilityRole="switch"
            accessibilityState={{ disabled: !field.enabled, checked: field.value === true }}
            aria-checked={field.value === true}
            aria-disabled={!field.enabled}
            disabled={!field.enabled}
            style={styles.toggle}
            trackColor={{ false: activeTheme.color.border, true: activeTheme.color.accent }}
            thumbColor={activeTheme.color.onAccent}
            value={field.value === true}
            onValueChange={write}
          />
        );
      case 'boolean-choice':
        if (field.readOnly) return <ReadOnlyValue field={field} styles={styles} />;
        return (
          <BooleanChoiceEntry
            node={node}
            field={field}
            a11y={a11y}
            write={write}
            styles={styles}
            activeTheme={activeTheme}
            {...(rowKey === undefined ? {} : { rowKey })}
            translate={translate}
          />
        );
      case 'choice':
        if (field.readOnly) return <ReadOnlyValue field={field} styles={styles} />;
        return (
          <ChoiceEntry
            node={node}
            field={field}
            a11y={a11y}
            write={write}
            styles={styles}
            activeTheme={activeTheme}
            {...(rowKey === undefined ? {} : { rowKey })}
            translate={translate}
          />
        );
      case 'list':
        if (field.readOnly) return <ReadOnlyValue field={field} styles={styles} />;
        return (
          <ListEntry
            node={node}
            field={field}
            a11y={a11y}
            write={write}
            styles={styles}
            activeTheme={activeTheme}
            {...(rowKey === undefined ? {} : { rowKey })}
            translate={translate}
          />
        );
      case 'rank':
        if (field.readOnly) return <ReadOnlyValue field={field} styles={styles} />;
        return (
          <RankEntry
            node={node}
            field={field}
            a11y={a11y}
            write={write}
            styles={styles}
            {...(rowKey === undefined ? {} : { rowKey })}
            translate={translate}
          />
        );
      case 'signature':
        // Rebinding retires the old entry's pending ceremony through its unmount guard.
        return (
          <SignatureEntry
            key={field.bindingKey}
            field={field}
            a11y={a11y}
            styles={styles}
            {...(rowKey === undefined ? {} : { rowKey })}
            translate={translate}
          />
        );
      case 'media':
        // Rebinding retires the old entry's pending capture through its unmount guard.
        return (
          <MediaEntry
            key={field.bindingKey}
            node={node}
            field={field}
            a11y={a11y}
            write={write}
            styles={styles}
            {...(rowKey === undefined ? {} : { rowKey })}
            translate={translate}
          />
        );
      case 'barcode':
        // Rebinding retires the old entry's pending scan through its unmount guard.
        return (
          <BarcodeEntry
            key={field.bindingKey}
            node={node}
            field={field}
            a11y={a11y}
            write={write}
            styles={styles}
            activeTheme={activeTheme}
            {...(rowKey === undefined ? {} : { rowKey })}
            translate={translate}
          />
        );
      case 'position':
        // Rebinding retires the old entry's pending reading through its unmount guard.
        return (
          <PositionEntry
            key={field.bindingKey}
            field={field}
            a11y={a11y}
            write={write}
            styles={styles}
            activeTheme={activeTheme}
            {...(rowKey === undefined ? {} : { rowKey })}
            translate={translate}
          />
        );
      case 'duration':
        if (field.readOnly) return <ReadOnlyValue field={field} styles={styles} />;
        return (
          <DurationEntry
            node={node}
            field={field}
            a11y={a11y}
            write={write}
            styles={styles}
            activeTheme={activeTheme}
            {...(rowKey === undefined ? {} : { rowKey })}
          />
        );
      case 'address':
        if (field.readOnly) return <ReadOnlyValue field={field} styles={styles} />;
        return (
          <AddressEntry
            node={node}
            field={field}
            a11y={a11y}
            write={write}
            styles={styles}
            activeTheme={activeTheme}
            {...(rowKey === undefined ? {} : { rowKey })}
          />
        );
      default:
        return assertNeverPlan(plan);
    }
  })();
  return (
    <>
      {body}
      {refusal === undefined ? null : (
        <Text
          style={styles.danger}
          {...(refusalId === undefined ? {} : { nativeID: refusalId })}
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
        >
          {refusal}
        </Text>
      )}
    </>
  );
}

function assertNeverPlan(value: never): never {
  throw new Error(`unreachable control plan: ${JSON.stringify(value)}`);
}

/** The two option roles: a single choice, and a member of a selection. */
type OptionRole = 'radio' | 'checkbox';

/**
 * One focusable option in a choice, list or rank domain.
 *
 * React Native has no group relation a plain `View` can use to name the controls it encloses: a
 * view that is not itself an accessibility element is never announced with its children. The
 * field's projected label therefore leads every option's accessible name, so a reader who lands
 * on an option hears the question it answers. The field's active error travels with the same
 * projection, as the platform hint and as the Web-mapped description relation, so the reason the
 * field is invalid is reachable from the option rather than only from a sibling sentence.
 *
 * One component paints every option chip, which is what keeps the option domains that paint a
 * radio or a checkbox from stating their accessibility differently. An unavailable option stays
 * pressable: the press reaches the session's own policy, which stages the write for confirmation,
 * so the answer is the hint that says why it is unavailable rather than disabled state.
 */
function OptionChip({
  role,
  selected,
  enabled,
  label,
  answer,
  a11y,
  onPress,
  buttonRef,
  styles,
}: {
  readonly role: OptionRole;
  readonly selected: boolean;
  readonly enabled: boolean;
  readonly label: string;
  readonly answer?: string;
  readonly a11y: EntryA11y;
  readonly onPress: () => void;
  readonly buttonRef?: (instance: PressableInstance | null) => void;
  readonly styles: FieldStyles;
}): ReactElement {
  const named = controlA11yProps(
    {
      ...a11y.props,
      accessibilityLabel: `${a11y.props.accessibilityLabel}: ${label}`,
      ...(answer === undefined ? {} : { accessibilityHint: answer }),
    },
    {
      ...(a11y.errorHint === undefined ? {} : { errorHint: a11y.errorHint }),
      ...(a11y.describedBy === undefined ? {} : { describedBy: a11y.describedBy }),
      ...(a11y.invalid === true ? { invalid: true } : {}),
    },
  );
  return (
    <Pressable
      {...named}
      {...(buttonRef === undefined ? {} : { ref: buttonRef })}
      accessibilityRole={role}
      accessibilityState={{ checked: selected, disabled: !enabled }}
      aria-checked={selected}
      aria-disabled={!enabled}
      disabled={!enabled}
      onPress={onPress}
      style={selected ? styles.selected : styles.option}
    >
      <Text style={styles.body}>{label}</Text>
      {answer === undefined ? null : <Text style={styles.description}>{answer}</Text>}
    </Pressable>
  );
}

/**
 * A declared option domain: one pressable per option, plus a search input for `combobox` controls.
 *
 * A `timeslot` states a host source instead of a fixed list, and its items arrive from
 * `useAsyncOptions` keyed by the declared dependencies; a source the host does not answer paints
 * the load failure rather than a box that could only write a value the contract refuses.
 */
function ChoiceEntry({
  node,
  field,
  a11y,
  write,
  styles,
  activeTheme,
  rowKey,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  const copy = useHostCopy();
  const [query, setQuery] = useState('');
  const { setInputRef, focusNext } = useInputChain(node.fieldId, rowKey);
  const focusOptionRef = useFocusableControl(node.fieldId, rowKey);
  const options = node.declaration.options;
  if (options === undefined && node.declaration.optionSource !== undefined) {
    return (
      <AsyncChoice
        node={node}
        field={field}
        a11y={a11y}
        write={write}
        styles={styles}
        activeTheme={activeTheme}
        {...(rowKey === undefined ? {} : { rowKey })}
        translate={translate}
      />
    );
  }
  if (options === undefined) return <ReadOnlyValue field={field} styles={styles} />;
  const searchable = node.control === 'combobox';
  const visibleOptions = searchable
    ? filterOptionsByQuery(
        options,
        query,
        (option) => translate(option.labelKey),
        (option) => String(option.code),
      )
    : options;
  const searchA11y = controlA11yProps(
    {
      ...a11y.props,
      accessibilityLabel: copy.searchOptions(a11y.props.accessibilityLabel),
    },
    a11y,
  );
  return (
    <View style={styles.stack}>
      {searchable ? (
        <TextInput
          {...searchA11y}
          style={styles.input}
          placeholderTextColor={activeTheme.color.muted}
          placeholder={copy.searchOptions(node.label)}
          editable={field.mayWrite}
          value={query}
          onChangeText={setQuery}
          onBlur={field.onBlur}
          returnKeyType="next"
          blurOnSubmit={false}
          onSubmitEditing={() => focusNext()}
          ref={setInputRef}
        />
      ) : null}
      <View
        style={styles.row}
        accessibilityRole="radiogroup"
        {...controlA11yProps(a11y.props, a11y)}
        accessibilityState={{ disabled: !field.enabled }}
        aria-disabled={!field.enabled}
      >
        {visibleOptions.map((option, index) => {
          const value = optionCodeValue(node.declaration, option.code);
          const selected = sameWireValue(field.value, value);
          const label = translate(option.labelKey);
          const answer = availabilityOf(
            field,
            value,
            node.label,
            label,
            translate,
            copy,
            node.declaration,
          );
          return (
            <OptionChip
              key={String(option.code)}
              role="radio"
              selected={selected}
              enabled={field.enabled}
              label={label}
              {...(answer === undefined ? {} : { answer })}
              a11y={a11y}
              {...(!searchable && index === 0 ? { buttonRef: focusOptionRef } : {})}
              onPress={() => write(value)}
              styles={styles}
            />
          );
        })}
      </View>
      {searchable && visibleOptions.length === 0 ? (
        <Text style={styles.description} accessibilityLiveRegion="polite">
          {copy.noMatches()}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * The record's answer for one offered code, in the host's words, or `undefined` when available.
 *
 * An unavailable code states the sentence its declaration carries; a code the record cannot
 * decide states the open question with its cause. This is the one place the device reads the
 * answer, so the hint, the painted reason and the control's pressability cannot disagree.
 */
function availabilityOf(
  field: FieldProps,
  code: WireValue,
  fieldLabel: string,
  label: string,
  translate: RenderTranslate,
  copy: HostCopy,
  declaration?: CompiledField,
): string | undefined {
  const answer = (field.unavailableOptions ?? []).find((entry) =>
    sameWireValue(
      declaration === undefined ? entry.code : optionCodeValue(declaration, entry.code),
      code,
    ),
  );
  if (answer === undefined) return undefined;
  if (answer.messageKey !== undefined) return translate(answer.messageKey, answer.params);
  return answer.state === 'unavailable'
    ? copy.unavailableOption(label)
    : copy.undeterminedOption(fieldLabel, label, answer.cause ?? 'unknown');
}

/**
 * A boolean painted as its two codes.
 *
 * The compiler admits `select`/`radio`/`combobox` on a boolean and states the two codes as the
 * strings `"true"` and `"false"`; the field's wire value is a JSON boolean. Choosing a code
 * therefore writes the boolean it names, never the code itself, which the wire would refuse.
 */
function BooleanChoiceEntry({
  node,
  field,
  a11y,
  write,
  styles,
  activeTheme,
  rowKey,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  const copy = useHostCopy();
  const [query, setQuery] = useState('');
  const { setInputRef, focusNext } = useInputChain(node.fieldId, rowKey);
  const focusOptionRef = useFocusableControl(node.fieldId, rowKey);
  const declared = node.declaration.options;
  const options =
    declared === undefined
      ? ([
          { code: 'true', labelKey: '' },
          { code: 'false', labelKey: '' },
        ] as const)
      : declared;
  const searchable = node.control === 'combobox';
  const visibleOptions = searchable
    ? filterOptionsByQuery(
        options,
        query,
        (option) => (option.labelKey === '' ? String(option.code) : translate(option.labelKey)),
        (option) => String(option.code),
      )
    : options;
  const searchA11y = controlA11yProps(
    {
      ...a11y.props,
      accessibilityLabel: copy.searchOptions(a11y.props.accessibilityLabel),
    },
    a11y,
  );
  return (
    <View style={styles.stack}>
      {searchable ? (
        <TextInput
          {...searchA11y}
          style={styles.input}
          placeholderTextColor={activeTheme.color.muted}
          placeholder={copy.searchOptions(node.label)}
          editable={field.mayWrite}
          value={query}
          onChangeText={setQuery}
          onBlur={field.onBlur}
          returnKeyType="next"
          blurOnSubmit={false}
          onSubmitEditing={() => focusNext()}
          ref={setInputRef}
        />
      ) : null}
      <View
        style={styles.row}
        accessibilityRole="radiogroup"
        {...controlA11yProps(a11y.props, a11y)}
        accessibilityState={{ disabled: !field.enabled }}
        aria-disabled={!field.enabled}
      >
        {visibleOptions.map((option, index) => {
          const value = optionCodeValue(node.declaration, option.code);
          const selected = sameWireValue(field.value, value);
          const label = option.labelKey === '' ? String(option.code) : translate(option.labelKey);
          const answer = availabilityOf(
            field,
            value,
            node.label,
            label,
            translate,
            copy,
            node.declaration,
          );
          return (
            <OptionChip
              key={String(option.code)}
              role="radio"
              selected={selected}
              enabled={field.enabled}
              label={label}
              {...(answer === undefined ? {} : { answer })}
              a11y={a11y}
              {...(!searchable && index === 0 ? { buttonRef: focusOptionRef } : {})}
              onPress={() => write(value)}
              styles={styles}
            />
          );
        })}
      </View>
      {searchable && visibleOptions.length === 0 ? (
        <Text style={styles.description} accessibilityLiveRegion="polite">
          {copy.noMatches()}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * A choice whose domain the host loads on demand, whether a timeslot or a generic host domain.
 *
 * The items come from `useAsyncOptions`, keyed by the declared dependencies, so the host offers
 * the slots for the window the form holds and one change loads one source. The selected item is
 * matched by the wire contract's own equality, because a timeslot is an object rather than a
 * code.
 */
/**
 * Deduplicates paginated host items by canonical wire value, keeping each value's first position
 * while taking the latest page's item so updated labels or availability replace stale entries.
 */
function deduplicateOptionItems(items: readonly OptionItem[]): readonly OptionItem[] {
  const indexByKey = new Map<string, number>();
  const unique: OptionItem[] = [];
  for (const item of items) {
    const key = canonicalizeRestricted(item.value);
    const existing = indexByKey.get(key);
    if (existing === undefined) {
      indexByKey.set(key, unique.length);
      unique.push(item);
    } else {
      unique[existing] = item;
    }
  }
  return unique;
}

function AsyncChoice({
  node,
  field,
  a11y,
  write,
  styles,
  activeTheme,
  rowKey,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  const pages = useAsyncOptions(node.fieldId, rowKey);
  const copy = useHostCopy();
  const display = useHostValueDisplay();
  const [query, setQuery] = useState('');
  const [localFilterFallback, setLocalFilterFallback] = useState(false);
  const { setInputRef, focusNext } = useInputChain(node.fieldId, rowKey);
  const focusOptionRef = useFocusableControl(node.fieldId, rowKey);
  const items = deduplicateOptionItems(pages.items);
  const heldValue =
    field.value === undefined || field.value === null || field.withheld === true
      ? undefined
      : field.value;
  const heldInItems =
    heldValue !== undefined && items.some((item) => sameWireValue(item.value, heldValue));
  const heldOffered =
    heldValue === undefined || heldInItems
      ? undefined
      : pages.offered.find((item) => sameWireValue(item.value, heldValue));
  // Keep a committed choice visible while the domain may still hold it on a page not yet loaded
  // (or while pages are still loading / failed), and keep any value this basis already offered in
  // `pages.offered` even if the current page window omits it. Once the full domain has resolved
  // without offering the value, it is withdrawn rather than painted as a bookable choice.
  const keepUnloadedHeld =
    heldValue !== undefined &&
    !heldInItems &&
    heldOffered === undefined &&
    pages.readable &&
    (!pages.resolved || pages.error !== undefined || pages.hasMore);
  const displayedItems: readonly OptionItem[] =
    heldOffered !== undefined
      ? [...items, heldOffered]
      : keepUnloadedHeld
        ? [...items, { value: heldValue, labelKey: '' }]
        : items;
  const searchable = node.control === 'combobox';
  const hasSearchQuery = searchable && query.trim() !== '';
  const visibleItems =
    searchable && localFilterFallback
      ? filterOptionsByQuery(
          displayedItems,
          query,
          (item) =>
            item.labelKey === ''
              ? renderValueText(item.value, display, node.declaration.primitive)
              : translate(item.labelKey),
          (item) =>
            typeof item.value === 'string' || typeof item.value === 'number'
              ? String(item.value)
              : canonicalizeRestricted(item.value),
        )
      : displayedItems;
  const selected = visibleItems.findIndex((item) => sameWireValue(item.value, field.value));
  const searchA11y = controlA11yProps(
    {
      ...a11y.props,
      accessibilityLabel: copy.searchOptions(a11y.props.accessibilityLabel),
    },
    a11y,
  );
  return (
    <View style={styles.stack}>
      {searchable ? (
        <TextInput
          {...searchA11y}
          style={styles.input}
          placeholderTextColor={activeTheme.color.muted}
          placeholder={copy.searchOptions(node.label)}
          editable={field.mayWrite}
          value={query}
          onChangeText={(next) => {
            setQuery(next);
            const delegated = trySearchOptions(pages.search, next);
            setLocalFilterFallback(!delegated);
          }}
          onBlur={field.onBlur}
          returnKeyType="next"
          blurOnSubmit={false}
          onSubmitEditing={() => focusNext()}
          ref={setInputRef}
        />
      ) : null}
      <View
        style={styles.row}
        accessibilityRole="radiogroup"
        {...controlA11yProps(a11y.props, a11y)}
        accessibilityState={{ disabled: !field.mayWrite }}
        aria-disabled={!field.mayWrite}
      >
        {visibleItems.map((item, index) => {
          const chosen = index === selected;
          const label =
            item.labelKey === ''
              ? renderValueText(item.value, display, node.declaration.primitive)
              : translate(item.labelKey);
          const itemUnavailable = hostItemUnavailableReason(item, label, translate, copy);
          const answer =
            availabilityOf(
              field,
              item.value,
              node.label,
              label,
              translate,
              copy,
              node.declaration,
            ) ?? itemUnavailable;
          return (
            <OptionChip
              key={canonicalizeRestricted(item.value)}
              role="radio"
              selected={chosen}
              enabled={field.mayWrite && item.available !== false}
              label={label}
              {...(answer === undefined ? {} : { answer })}
              a11y={a11y}
              {...(!searchable && index === 0 ? { buttonRef: focusOptionRef } : {})}
              onPress={() => {
                if (item.available !== false) write(item.value);
              }}
              styles={styles}
            />
          );
        })}
        <OptionPagesStatus
          node={node}
          pages={pages}
          styles={styles}
          translate={translate}
          hasSearchQuery={hasSearchQuery}
        />
      </View>
      {searchable && localFilterFallback && hasSearchQuery && visibleItems.length === 0 ? (
        <Text style={styles.description} accessibilityLiveRegion="polite">
          {copy.noMatches()}
        </Text>
      ) : null}
    </View>
  );
}

/** Translated labels of declared top-level host-source dependencies that currently hold no value. */
function missingDependencyLabels(
  node: RenderControlNode,
  fields: readonly CompiledField[],
  values: Readonly<Record<string, WireValue>>,
  translate: RenderTranslate,
): readonly string[] {
  const source = node.declaration.optionSource;
  if (source?.kind !== 'host' || source.dependsOn === undefined || source.dependsOn.length === 0) {
    return [];
  }
  const topLevel = new Map(fields.map((entry) => [entry.fieldId, entry]));
  const missing: string[] = [];
  for (const depId of source.dependsOn) {
    const declaration = topLevel.get(depId);
    if (declaration === undefined) continue;
    const value = values[depId];
    if (value === undefined || value === null || value === '') {
      missing.push(declaration.labelKey === undefined ? depId : translate(declaration.labelKey));
    }
  }
  return missing;
}

/** The loading, failure and reader-controlled next-page state every host domain shares. */
function OptionPagesStatus({
  node,
  pages,
  styles,
  translate,
  hasSearchQuery = false,
}: {
  readonly node: RenderControlNode;
  readonly pages: ReturnType<typeof useAsyncOptions>;
  readonly styles: FieldStyles;
  readonly translate: RenderTranslate;
  readonly hasSearchQuery?: boolean;
}): ReactElement {
  const copy = useHostCopy();
  const fields = useFields();
  const form = useForm();
  const empty =
    pages.readable &&
    pages.resolved &&
    pages.error === undefined &&
    pages.items.length === 0 &&
    !pages.hasMore;
  const missing =
    empty && !hasSearchQuery
      ? missingDependencyLabels(node, fields, form.getValues(), translate)
      : [];
  return (
    <>
      {pages.hasMore ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copy.loadMoreOptions()}
          accessibilityState={{ disabled: pages.loading }}
          aria-disabled={pages.loading}
          disabled={pages.loading}
          onPress={pages.loadMore}
          style={styles.option}
        >
          <Text style={styles.body}>{copy.loadMoreOptions()}</Text>
        </Pressable>
      ) : null}
      {pages.loading ? <Text style={styles.description}>{copy.loadingOptions()}</Text> : null}
      {empty ? (
        <Text style={styles.description} accessibilityLiveRegion="polite">
          {hasSearchQuery
            ? copy.noMatches()
            : missing.length > 0
              ? copy.optionsNeedDependencies(missing)
              : copy.emptyOptions()}
        </Text>
      ) : null}
      {pages.error === undefined ? null : (
        <Text style={styles.danger} accessibilityRole="alert" accessibilityLiveRegion="assertive">
          {copy.optionsFailed()}
        </Text>
      )}
    </>
  );
}

/**
 * A captured signature: its value, and the host's sign action when this device has a signer.
 *
 * The binding is read like every other host-domain control: nothing here writes a signature the
 * wire contract did not produce, and the action asks the host to sign the record as it stands.
 * A device with no signer paints the value and the localized unavailability explanation rather
 * than a button that could only fail.
 *
 * The signer is host code on the other side of a boundary, so a synchronous throw and a rejected
 * promise are the same failure, and neither may escape a press handler unhandled. The guards are
 * refs rather than state because none may wait for a render: a second press while the signer's
 * sheet is open is ignored, so two ceremonies can never race over one attestation, and a
 * settlement after the control is gone touches neither its state nor the record.
 */
function SignatureEntry({
  field,
  a11y,
  styles,
  rowKey,
  translate,
}: {
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly styles: FieldStyles;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  const { captureSignature } = useHostActions();
  const copy = useHostCopy();
  const focusControlRef = useFocusableControl(field.fieldId, rowKey);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const inFlight = useRef(false);
  const asyncBinding = useBindingAttempt(field.setValue, () => {
    inFlight.current = false;
    setPending(false);
    setFailure(undefined);
  });
  // A read-only or disabled viewer must not be offered the signer, matching the Web adapter.
  if (!field.enabled || field.access !== 'read_write')
    return <ReadOnlyValue field={field} styles={styles} />;
  const label = translate(field.descriptor.labelKey ?? field.fieldId);
  if (captureSignature === undefined) {
    return (
      <>
        <ReadOnlyValue field={field} styles={styles} />
        <Text style={styles.description}>{copy.signatureUnavailable(label)}</Text>
      </>
    );
  }
  const settle = (detail: string | undefined, attempt: number): void => {
    if (!asyncBinding.owns(attempt)) return;
    inFlight.current = false;
    setPending(false);
    setFailure(detail);
  };
  const fail = (error: unknown, attempt: number): void => {
    settle(
      error instanceof Error && error.message !== '' ? error.message : copy.signerFailed(),
      attempt,
    );
  };
  const capture = (): void => {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setFailure(undefined);
    const attempt = asyncBinding.begin();
    const request: SignatureCaptureRequest = {
      label,
      ...(field.rowKey === undefined ? {} : { rowKey: field.rowKey }),
    };
    try {
      void captureSignature(field.fieldId, request).then(
        (detail) => settle(detail, attempt),
        (error: unknown) => fail(error, attempt),
      );
    } catch (error) {
      fail(error, attempt);
    }
  };
  return (
    <>
      <ReadOnlyValue field={field} styles={styles} />
      <Pressable
        {...controlA11yProps(a11y.props, a11y)}
        ref={focusControlRef}
        accessibilityRole="button"
        accessibilityLabel={copy.captureSignature(a11y.props.accessibilityLabel)}
        accessibilityState={{ disabled: pending, busy: pending }}
        aria-disabled={pending}
        aria-busy={pending}
        disabled={pending}
        onPress={capture}
        style={styles.option}
      >
        <Text style={styles.body}>{copy.captureSignature(label)}</Text>
      </Pressable>
      {failure === undefined ? null : (
        <View accessibilityRole="alert" accessibilityLiveRegion="assertive">
          <Text style={styles.danger}>{copy.captureFailed()}</Text>
          <Text style={styles.danger}>{failure}</Text>
        </View>
      )}
    </>
  );
}

/** Why a captured media reference could not be committed. */
type MediaFailure =
  | { readonly kind: 'constraint'; readonly sentence: string }
  | { readonly kind: 'failed'; readonly sentence: string; readonly detail?: string };

/** Validates a host-returned `media_ref` against declared `accept`/`minBytes`/`maxBytes`. */
function mediaConstraintRefusal(
  reference: WireRecord,
  label: string,
  declaration: CompiledField,
  copy: HostCopy,
): string | undefined {
  const rawBytes = reference['byteSize'];
  const bytes = typeof rawBytes === 'number' && Number.isFinite(rawBytes) ? rawBytes : undefined;
  if (bytes !== undefined && declaration.maxBytes !== undefined && bytes > declaration.maxBytes) {
    return copy.mediaConstraint(label, 'maxBytes', declaration.maxBytes, bytes);
  }
  if (bytes !== undefined && declaration.minBytes !== undefined && bytes < declaration.minBytes) {
    return copy.mediaConstraint(label, 'minBytes', declaration.minBytes, bytes);
  }
  const rawMime = reference['mime'];
  const mime = typeof rawMime === 'string' ? rawMime : '';
  if (
    mime !== '' &&
    declaration.accept !== undefined &&
    declaration.accept.length > 0 &&
    !mediaAcceptMatches(declaration.accept, mime)
  ) {
    return copy.mediaConstraint(label, 'accept', declaration.accept, mime);
  }
  return undefined;
}

/**
 * Human-readable name for one attached `media_ref` item in a list or preview.
 *
 * Uses the host-supplied filename when present, or the display port's friendly type-and-size text.
 * Internal storage `id` values are never surfaced in visible text or accessible labels.
 */
function mediaItemLabel(item: WireValue, index: number, display: ValueDisplay): string {
  if (isRecord(item)) {
    const name = item['name'];
    if (typeof name === 'string' && name !== '') return name;
    const filename = item['filename'];
    if (typeof filename === 'string' && filename !== '') return filename;
    const formatted = display(item, 'media_ref');
    if (formatted !== undefined && formatted !== '') return formatted;
  }
  return `#${String(index + 1)}`;
}

/**
 * A captured reference's preview image, when the host can supply one.
 *
 * The port states a URI for a reference the host already stores; the adapter draws nothing itself
 * and never uploads. Only an image is painted: a document or a recording has no thumbnail, and
 * the text row below already names it. The accessible name is the file's own name, the text the
 * row states beside the picture, because an image with no name is announced as nothing useful and
 * a reader who lands on it needs to know which attachment it belongs to.
 */
function MediaPreview({
  item,
  name,
  mediaSrc,
  styles,
}: {
  readonly item: WireValue | undefined;
  readonly name: string;
  readonly mediaSrc: HostActions['mediaSrc'];
  readonly styles: FieldStyles;
}): ReactElement | null {
  if (mediaSrc === undefined || !isRecord(item)) return null;
  const mime = item['mime'];
  if (typeof mime !== 'string' || !mime.startsWith('image/')) return null;
  const src = mediaSrc(item);
  if (src === undefined) return null;
  return <Image source={{ uri: src }} accessibilityLabel={name} style={styles.preview} />;
}

/**
 * A single captured reference as it reads: its preview, when the host supplies one, and its line.
 */
function MediaValue({
  field,
  mediaSrc,
  styles,
}: {
  readonly field: FieldProps;
  readonly mediaSrc: HostActions['mediaSrc'];
  readonly styles: FieldStyles;
}): ReactElement {
  const display = useHostValueDisplay();
  return (
    <>
      <MediaPreview
        item={field.value}
        name={mediaItemLabel(field.value ?? null, 0, display)}
        mediaSrc={mediaSrc}
        styles={styles}
      />
      <ReadOnlyValue field={field} styles={styles} />
    </>
  );
}

/** Projects a host capture error into a `MediaFailure` without repeating the generic headline. */
function mediaFailureOf(error: unknown, copy: HostCopy): MediaFailure {
  const detail =
    error instanceof Error && error.message !== '' && error.message !== copy.mediaFailed()
      ? error.message
      : undefined;
  return {
    kind: 'failed',
    sentence: copy.mediaFailed(),
    ...(detail === undefined ? {} : { detail }),
  };
}

/**
 * Appends one captured reference through the engine's structural door, outside the handler.
 *
 * The append commits the row the engine holds rather than the list this render can see, so every
 * row already in the list keeps the identity it was keyed with; only the capture takes a new one.
 * A refusal is the engine's own, and it is painted: a structural call throws what no component
 * could catch from a press handler.
 */
function appendMediaRow(
  append: (value: WireValue) => void,
  reference: WireRecord,
  copy: HostCopy,
): MediaFailure | undefined {
  try {
    append(reference);
    return undefined;
  } catch (error) {
    const detail = error instanceof Error && error.message !== '' ? error.message : undefined;
    return {
      kind: 'failed',
      sentence: copy.rowAddFailed(),
      ...(detail === undefined ? {} : { detail }),
    };
  }
}

/**
 * Reads the latest committed media array from the session store to avoid stale closure overwrites.
 *
 * Reading through `form.getField(field.fieldId, field.rowKey)` resolves top-level arrays, members
 * nested inside a `record` container, and repeating-row arrays uniformly against committed state.
 *
 * `undefined` means the committed state withholds the list, or the session could not answer for
 * it at all. Appending a captured reference to an array this device may not read would commit
 * `[reference]`, replacing every item the server holds with the one just taken, so a caller that
 * gets `undefined` must write nothing at all. The render-time `field.value` is not a fallback: it
 * is the copy the caller already holds, and committing an append onto it is exactly the stale
 * overwrite this read exists to prevent.
 */
function latestMediaItems(
  form: ReturnType<typeof useForm>,
  field: FieldProps,
): readonly WireValue[] | undefined {
  if (field.withheld === true) return undefined;
  try {
    const state = form.getField(field.fieldId, field.rowKey);
    if (state.value.kind === 'withheld') return undefined;
    if (state.value.kind === 'value' && Array.isArray(state.value.value)) {
      return state.value.value;
    }
    return [];
  } catch {
    return undefined;
  }
}

/**
 * One row per attached reference, keyed by the key the list allocated for it.
 *
 * A media list's rows are the session's own identities (`useFieldArray`) wherever the container
 * has them: two entries may hold the same reference, and only the identity says which of them the
 * reader removed. A key derived from the value cannot, even with an occurrence count: removing the
 * first of two identical rows leaves the second carrying what was the first's key, so React
 * reconciles the surviving row as the row that is gone.
 *
 * A list the engine addresses no rows for (a `media_ref[]` inside a repeating record row) takes
 * its keys from `useUnaddressedRowKeys`, which keeps them across the removals this list performs.
 * The value-derived key below fills in a key `keys` does not carry: the answer such a list has
 * always had when nothing planned its current shape.
 */
function mediaRowKeys(
  items: readonly WireValue[],
  keys: readonly string[],
): readonly { readonly key: string; readonly canonical: string; readonly item: WireValue }[] {
  const occurrences = new Map<string, number>();
  const rows: { key: string; canonical: string; item: WireValue }[] = [];
  for (const [index, item] of items.entries()) {
    const canonical = canonicalizeRestricted(item);
    const occurrence = occurrences.get(canonical) ?? 0;
    occurrences.set(canonical, occurrence + 1);
    // A stated key is the identity alone: a value-derived suffix would move with the occurrence
    // count. The suffix is only the gap filler, for a list that states no key.
    rows.push({ key: keys[index] ?? `${canonical}#${String(occurrence)}`, canonical, item });
  }
  return rows;
}

/** The sentence one refused media-list removal paints, with the engine's own detail. */
interface MediaRemovalRefusal {
  readonly sentence: string;
  readonly detail?: string;
}

/**
 * The rows of one `media_ref[]`, with a remove button where the host offers writes.
 *
 * A row is the session's identity for it, so attaching or removing a file leaves every other row
 * mounted. Removal is the store's identity-addressed operation for the same reason: rewriting the
 * whole list re-reconciles a manifest whose length just changed, which mints a fresh id for every
 * row. A list this binding addresses no rows for keeps the value-based rewrite it has always used,
 * which is the one case where a position is the only thing to match on.
 *
 * A refused removal is painted here, never thrown out of the press handler and never swallowed:
 * the reader pressed a button and nothing changed, so the list says why.
 */
interface MediaRowListProps {
  readonly field: FieldProps;
  readonly items: readonly WireValue[];
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly copy: HostCopy;
  readonly canRemove: boolean;
  /** The keys of an unaddressed list, kept by the binding that appends to it as well as removes. */
  readonly unaddressed: UnaddressedRowKeys;
}

function MediaRowListCore({
  field,
  items,
  write,
  styles,
  copy,
  canRemove,
  unaddressed,
  array,
}: MediaRowListProps & { readonly array?: FieldArray }): ReactElement {
  const form = useForm();
  const { mediaSrc } = useHostActions();
  const display = useHostValueDisplay();
  const [refusal, setRefusal] = useState<MediaRemovalRefusal | undefined>(undefined);
  // The rows are the session's identities where the container has them, so a removal keeps every
  // surviving row's element. A row-bound or otherwise unaddressed list has no identity to read, so
  // it keeps the keys it allocated for the list it committed (`useUnaddressedRowKeys`).
  const arrayRows = array?.rows ?? [];
  const keys =
    arrayRows.length === items.length ? arrayRows.map((row) => row.bindingKey) : unaddressed.keys;
  const rows = mediaRowKeys(items, keys);
  if (rows.length === 0) return <ReadOnlyValue field={field} styles={styles} />;
  const removeRow = (index: number, canonical: string): void => {
    setRefusal(undefined);
    const identity = arrayRows[index];
    if (array === undefined || identity === undefined) {
      // A list the session cannot answer for is one this removal cannot address: writing the
      // render-time copy instead would delete an item the record holds and this render never saw.
      const current = latestMediaItems(form, field);
      if (current === undefined) return;
      const atExactIndex = current[index];
      const removeAt =
        atExactIndex !== undefined && canonicalizeRestricted(atExactIndex) === canonical
          ? index
          : current.findIndex((entry) => canonicalizeRestricted(entry) === canonical);
      if (removeAt === -1) return;
      // The keys are planned against the list on screen, so a list that already moved is committed
      // without a plan and re-derives its keys rather than naming a row that is not the one removed.
      if (sameWireValue(current, items)) unaddressed.expectRemoval(removeAt);
      write(current.filter((_, at) => at !== removeAt));
      return;
    }
    try {
      array.remove(identity.rowKey);
    } catch (error) {
      const detail = error instanceof Error && error.message !== '' ? error.message : undefined;
      setRefusal({
        sentence: copy.rowRemoveFailed(),
        ...(detail === undefined ? {} : { detail }),
      });
    }
  };
  return (
    <>
      <View style={styles.stack}>
        {rows.map(({ key, canonical, item }, index) => {
          const itemName = mediaItemLabel(item, index, display);
          let removed = false;
          return (
            <View key={key} style={styles.row}>
              <MediaPreview item={item} name={itemName} mediaSrc={mediaSrc} styles={styles} />
              <Text style={styles.body}>{itemName}</Text>
              {canRemove ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={copy.removeMedia(itemName)}
                  onPress={() => {
                    // A second event from this stale press must not remove the row that moves into
                    // its place after the first write.
                    if (removed) return;
                    removed = true;
                    removeRow(index, canonical);
                  }}
                  style={styles.option}
                >
                  <Text style={styles.body}>{copy.removeMedia(itemName)}</Text>
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </View>
      {refusal === undefined ? null : (
        <View accessibilityRole="alert" accessibilityLiveRegion="assertive">
          <Text style={styles.danger}>{refusal.sentence}</Text>
          {refusal.detail === undefined ? null : (
            <Text style={styles.danger}>{refusal.detail}</Text>
          )}
        </View>
      )}
    </>
  );
}

/**
 * Invokes the host's `captureMedia` port outside the component body so both synchronous throws
 * and asynchronous rejections settle through one error callback while keeping `MediaEntry`
 * React Compiler eligible with zero bailouts.
 */
function invokeMediaCapture(
  captureMedia: NonNullable<HostActions['captureMedia']>,
  fieldId: string,
  request: MediaCaptureRequest,
  onSuccess: (reference: WireRecord | undefined) => void,
  onError: (error: unknown) => void,
): void {
  try {
    void captureMedia(fieldId, request).then(onSuccess, onError);
  } catch (error) {
    onError(error);
  }
}

/**
 * A captured media reference (or list of references), driven by the host's `captureMedia` port.
 *
 * Without a host capture action, the control paints the stored value read-only rather than
 * offering a button that could only fail. With one, pressing attach passes the field's declared
 * bounds to the host, validates the returned `media_ref` against `accept`/`minBytes`/`maxBytes`,
 * and commits it (or appends it to the latest committed `media_ref[]` array).
 *
 * The host's `mediaSrc` port is what turns a stored reference into a picture: the adapter holds no
 * bytes, so every preview comes from the host, and a reference the host answers no URI for keeps
 * the text row it always had.
 */
interface MediaEntryProps {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}

function MediaEntry(props: MediaEntryProps): ReactElement {
  // A top-level list is addressed by the engine, so it takes the structural door and the rows it
  // already holds keep their identities. A list declared inside a repeating record row has no row
  // identity of its own, and `useFieldArray` refuses that binding before its values could paint,
  // so each shape binds its own component rather than a hook that may not be called at all.
  if (props.field.rowKey === undefined && props.node.declaration.primitive === 'array') {
    return <AddressedMediaEntry {...props} />;
  }
  return <MediaEntryCore {...props} />;
}

function AddressedMediaEntry(props: MediaEntryProps): ReactElement {
  return <MediaEntryCore {...props} array={useFieldArray(props.field.fieldId)} />;
}

function MediaEntryCore({
  node,
  field,
  a11y,
  write,
  styles,
  rowKey,
  translate,
  array,
}: MediaEntryProps & { readonly array?: FieldArray }): ReactElement {
  const form = useForm();
  const { captureMedia, mediaSrc } = useHostActions();
  const copy = useHostCopy();
  const focusControlRef = useFocusableControl(field.fieldId, rowKey);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<MediaFailure | undefined>(undefined);
  const inFlightRef = useRef(false);
  const asyncBinding = useBindingAttempt(field.setValue, () => {
    inFlightRef.current = false;
    setPending(false);
    setFailure(undefined);
  });
  const label = translate(field.descriptor.labelKey ?? field.fieldId);
  const isArray = node.declaration.primitive === 'array';
  // A capture is a write, so the trigger is offered exactly where a write would be accepted.
  // `mayWrite` is that one answer, and it admits an empty `write_only` binding. An append needs a
  // list the reader can see: a redacted list would be replaced by `[reference]`, and `withheld` is
  // the whole answer for the rest — false for a blind list the record holds nothing in, which the
  // session's own append delivers, and true for one that already holds rows.
  const canCapture =
    captureMedia !== undefined && field.mayWrite && (!isArray || field.withheld !== true);
  const items: readonly WireValue[] = isArray && Array.isArray(field.value) ? field.value : [];
  // A list inside a repeating record row has no engine identity, so its keys are the list's own.
  // The hook is called here rather than in the row list because the append below is this
  // component's, and a second instance would plan keys for a list the rows are not keyed by.
  const unaddressed = useUnaddressedRowKeys(items);
  const hasValue = isArray ? items.length > 0 : field.value !== undefined && field.value !== null;

  if (!canCapture && !isArray)
    return <MediaValue field={field} mediaSrc={mediaSrc} styles={styles} />;

  const capture = (): void => {
    if (captureMedia === undefined || inFlightRef.current || pending) return;
    inFlightRef.current = true;
    setPending(true);
    setFailure(undefined);
    const attempt = asyncBinding.begin();
    const { accept, minBytes, maxBytes } = node.declaration;
    const request: MediaCaptureRequest = {
      label,
      ...(field.rowKey === undefined ? {} : { rowKey: field.rowKey }),
      ...(accept === undefined ? {} : { accept }),
      ...(minBytes === undefined ? {} : { minBytes }),
      ...(maxBytes === undefined ? {} : { maxBytes }),
    };
    invokeMediaCapture(
      captureMedia,
      field.fieldId,
      request,
      (reference) => {
        if (!asyncBinding.owns(attempt)) return;
        inFlightRef.current = false;
        setPending(false);
        if (reference === undefined) return;
        const constraint = mediaConstraintRefusal(reference, label, node.declaration, copy);
        if (constraint !== undefined) {
          setFailure({ kind: 'constraint', sentence: constraint });
          return;
        }
        if (isArray) {
          // A list the session cannot answer for is not the list on screen: appending to the copy
          // this render holds would replace the items the record carries with the one just taken,
          // so nothing is written. The control has already painted its unreadable state, which is
          // the whole answer here. This read is live, not this render's `field`: an access answer
          // can turn while the capture is in flight, and the publish that states it has not
          // necessarily reached the render that started the capture.
          const current = latestMediaItems(form, field);
          if (current === undefined) return;
          if (array !== undefined) {
            // The engine appends the row it holds, so every row already in the list keeps the
            // identity it was keyed with and only the capture takes a new one; committing
            // `current + reference` instead would re-mint the survivors.
            const refusal = appendMediaRow(array.append, reference, copy);
            if (refusal !== undefined) setFailure(refusal);
            return;
          }
          // The appended row needs a key, and the rows on screen keep theirs only if the list about
          // to be committed is the one they were keyed for.
          if (sameWireValue(current, items)) unaddressed.expectAppend(reference);
          write([...current, reference]);
        } else {
          write(reference);
        }
      },
      (error) => {
        if (!asyncBinding.owns(attempt)) return;
        inFlightRef.current = false;
        setPending(false);
        setFailure(mediaFailureOf(error, copy));
      },
    );
  };

  return (
    <>
      {isArray ? (
        <MediaRowListCore
          field={field}
          items={items}
          write={write}
          styles={styles}
          copy={copy}
          canRemove={canCapture}
          unaddressed={unaddressed}
          {...(array === undefined ? {} : { array })}
        />
      ) : (
        <MediaValue field={field} mediaSrc={mediaSrc} styles={styles} />
      )}
      {canCapture ? (
        <View style={styles.row}>
          <Pressable
            {...controlA11yProps(a11y.props, a11y)}
            ref={focusControlRef}
            accessibilityRole="button"
            accessibilityLabel={`${a11y.props.accessibilityLabel}: ${copy.attachMedia()}`}
            accessibilityState={{ disabled: pending }}
            aria-disabled={pending}
            disabled={pending}
            onPress={capture}
            style={styles.option}
          >
            <Text style={styles.body}>{copy.attachMedia()}</Text>
          </Pressable>
          {!isArray && hasValue ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.removeMedia(label)}
              onPress={() => write(null)}
              style={styles.option}
            >
              <Text style={styles.body}>{copy.removeMedia(label)}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {failure === undefined ? null : failure.kind === 'constraint' ? (
        <Text style={styles.danger} accessibilityRole="alert" accessibilityLiveRegion="assertive">
          {failure.sentence}
        </Text>
      ) : (
        <View accessibilityRole="alert" accessibilityLiveRegion="assertive">
          <Text style={styles.danger}>{failure.sentence}</Text>
          {failure.detail === undefined ? null : (
            <Text style={styles.danger}>{failure.detail}</Text>
          )}
        </View>
      )}
    </>
  );
}

/**
 * A scan that failed, and the host's own reason when it stated one.
 *
 * An empty object is a stated failure the host gave no reason for, which is not the same as no
 * failure at all.
 */
interface BarcodeFailure {
  readonly detail?: string;
}

/**
 * Invokes the host's `scanBarcode` port outside the component body so both synchronous throws and
 * asynchronous rejections settle through one error callback while keeping `BarcodeEntry` React
 * Compiler eligible with zero bailouts.
 */
function invokeBarcodeScan(
  scanBarcode: NonNullable<HostActions['scanBarcode']>,
  fieldId: string,
  request: BarcodeScanRequest,
  onSuccess: (scanned: unknown) => void,
  onError: (error: unknown) => void,
): void {
  try {
    void scanBarcode(fieldId, request).then(onSuccess, onError);
  } catch (error) {
    onError(error);
  }
}

/**
 * A barcode entry: the manual code, plus the host's scan action when the host has one.
 *
 * The text entry is the control, not a fallback: a device with no scanner, a denied camera or a
 * damaged label still leaves the reader a way to answer, and a host that supplies no `scanBarcode`
 * gets exactly that entry with no button to press. A host that can scan returns the decoded
 * string, and the adapter writes it through the same path a keystroke uses.
 *
 * The scan is host code on the other side of a boundary, so a synchronous throw and a rejected
 * promise are the same failure, and neither may escape a press handler unhandled. The guards are
 * refs rather than state because none may wait for a render: a second trigger that arrives while
 * one scan is in flight is ignored, a settlement after the control is gone touches neither the
 * state nor the record, and a settlement after a newer manual edit cannot replace that answer or
 * its recovery.
 */
function BarcodeEntry({
  node,
  field,
  a11y,
  write,
  styles,
  activeTheme,
  rowKey,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  const { scanBarcode } = useHostActions();
  const copy = useHostCopy();
  const [scanning, setScanning] = useState(false);
  const [failure, setFailure] = useState<BarcodeFailure | undefined>(undefined);
  const inFlight = useRef(false);
  const manualEditVersion = useRef(0);
  const asyncBinding = useBindingAttempt(field.setValue, () => {
    inFlight.current = false;
    manualEditVersion.current += 1;
    setScanning(false);
    setFailure(undefined);
  });
  const label = translate(field.descriptor.labelKey ?? field.fieldId);
  const { setInputRef, focusNext } = useInputChain(node.fieldId, rowKey);
  const failureId = `${field.a11y.errorId}-barcode`;
  const failureText =
    failure === undefined ? undefined : joinTokens(copy.barcodeFailed(), failure.detail);
  const mergedHint = joinTokens(a11y.errorHint, failureText);
  const mergedDescribedBy = joinTokens(
    a11y.describedBy,
    failure === undefined ? undefined : failureId,
  );
  const controlA11y = controlA11yProps(a11y.props, {
    ...(mergedHint === undefined ? {} : { errorHint: mergedHint }),
    ...(mergedDescribedBy === undefined ? {} : { describedBy: mergedDescribedBy }),
    invalid: a11y.invalid === true || failure !== undefined,
  });
  // A scan is a write, so it is offered only where a write would be accepted: not on a computed
  // binding, a read-only or disabled one, or a value the record withholds from replacement.
  const canScan = scanBarcode !== undefined && field.mayWrite;
  const scan = (): void => {
    if (scanBarcode === undefined || inFlight.current) return;
    inFlight.current = true;
    setScanning(true);
    const editVersion = manualEditVersion.current;
    const attempt = asyncBinding.begin();
    const request: BarcodeScanRequest = {
      label,
      ...(field.rowKey === undefined ? {} : { rowKey: field.rowKey }),
    };
    invokeBarcodeScan(
      scanBarcode,
      field.fieldId,
      request,
      (scanned) => {
        if (!asyncBinding.owns(attempt)) return;
        inFlight.current = false;
        setScanning(false);
        // A newer manual answer owns the field. The old scan still settles its pending state, but
        // neither its value nor its failure may replace what the reader has since typed.
        if (editVersion !== manualEditVersion.current) return;
        // The host is a runtime boundary too: JavaScript can answer outside the promise's type.
        // Only a string is a decoded code, and in particular `null` must not become the authored
        // empty value; anything else is a failed scan rather than a decode to commit.
        if (typeof scanned !== 'string') {
          if (scanned !== undefined) setFailure({});
          return;
        }
        // A cancel keeps the code the reader already has; only a decode replaces it.
        if (scanned === '') return;
        write(scanned);
        setFailure(undefined);
      },
      (error) => {
        if (!asyncBinding.owns(attempt)) return;
        inFlight.current = false;
        setScanning(false);
        if (editVersion !== manualEditVersion.current) return;
        const detail = error instanceof Error && error.message !== '' ? error.message : undefined;
        setFailure(detail === undefined ? {} : { detail });
      },
    );
  };
  return (
    <>
      <View style={styles.row}>
        <TextInput
          {...controlA11y}
          style={styles.input}
          placeholderTextColor={activeTheme.color.muted}
          editable={field.mayWrite}
          keyboardType={node.hints.native.keyboardType}
          textContentType={node.hints.native.textContentType}
          // A decoded code is exact text: the platform may neither capitalise nor correct it.
          autoCapitalize="none"
          autoCorrect={false}
          {...(node.placeholder === undefined ? {} : { placeholder: node.placeholder })}
          value={typeof field.value === 'string' ? field.value : ''}
          onChangeText={(text) => {
            manualEditVersion.current += 1;
            // Typing is the manual path the failure sentence points at, so an accepted edit
            // retires it rather than leaving the reader told to do what they just did.
            write(text === '' ? null : text);
            setFailure(undefined);
          }}
          onBlur={field.onBlur}
          returnKeyType="next"
          blurOnSubmit={false}
          onSubmitEditing={() => focusNext()}
          ref={setInputRef}
        />
        {canScan ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.scanBarcode(label)}
            accessibilityState={{ disabled: scanning, busy: scanning }}
            aria-disabled={scanning}
            aria-busy={scanning}
            disabled={scanning}
            onPress={scan}
            style={styles.option}
          >
            <Text style={styles.body}>{copy.scanBarcode(label)}</Text>
          </Pressable>
        ) : null}
      </View>
      {canScan ? (
        // The node stays mounted so the pending sentence is announced: a live region that
        // arrives together with its text is silent in some readers.
        <Text
          style={styles.description}
          accessibilityLiveRegion="polite"
          testID={`barcode-scanning:${node.fieldId}:${String(rowKey ?? '')}`}
        >
          {scanning ? copy.barcodeScanning() : ''}
        </Text>
      ) : null}
      {failure === undefined ? null : (
        <View
          accessibilityRole="alert"
          // `alert` alone is not a live region on a device: Android and iOS announce an update
          // only from `accessibilityLiveRegion`, so a failed scan would arrive silently.
          accessibilityLiveRegion="assertive"
          nativeID={failureId}
          testID={`barcode-failure:${node.fieldId}:${String(rowKey ?? '')}`}
        >
          <Text style={styles.danger}>{copy.barcodeFailed()}</Text>
          {failure.detail === undefined ? null : (
            <Text style={styles.danger}>{failure.detail}</Text>
          )}
        </View>
      )}
    </>
  );
}

/** Converts a granted host position into the canonical closed coordinate record, or `undefined`. */
function canonicalPositionOf(
  reading: Extract<HostPositionResult, { readonly outcome: 'granted' }>,
): WireRecord | undefined {
  if (!Number.isFinite(reading.latitude) || !Number.isFinite(reading.longitude)) return undefined;
  if (reading.latitude < -90 || reading.latitude > 90) return undefined;
  if (reading.longitude < -180 || reading.longitude > 180) return undefined;
  if (
    reading.accuracy !== undefined &&
    (!Number.isFinite(reading.accuracy) || reading.accuracy < 0)
  ) {
    return undefined;
  }
  try {
    const latitude = canonicalDecimal(new AxiomDecimal(reading.latitude));
    const longitude = canonicalDecimal(new AxiomDecimal(reading.longitude));
    const accuracy =
      reading.accuracy === undefined
        ? undefined
        : canonicalDecimal(new AxiomDecimal(reading.accuracy));
    return {
      latitude,
      longitude,
      ...(accuracy === undefined ? {} : { accuracy }),
    };
  } catch {
    return undefined;
  }
}

const LATITUDE_LOW = '-90';
const LATITUDE_HIGH = '90';
const LONGITUDE_LOW = '-180';
const LONGITUDE_HIGH = '180';

type CoordinateMemberParse =
  | { readonly kind: 'empty' }
  | { readonly kind: 'partial' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'range' }
  | { readonly kind: 'value'; readonly value: string };

/**
 * Reads one manual latitude or longitude entry against its exact decimal-degree bounds.
 *
 * A leading minus or trailing decimal point stays a partial draft while typing so character-by-character
 * entry never erases or accuses the user mid-keystroke; complete decimals are canonicalised through
 * `AxiomDecimal` and range-checked with `compareDecimalTexts`.
 */
function parseCoordinateMember(raw: string, low: string, high: string): CoordinateMemberParse {
  const text = raw.trim();
  if (text === '') return { kind: 'empty' };
  if (text === '-' || text === '.' || text === '-.' || /^-?\d+\.$/u.test(text)) {
    return { kind: 'partial' };
  }
  if (text === '-0' || !DECIMAL_TEXT_PATTERN.test(text)) return { kind: 'invalid' };
  let canonical: string;
  try {
    canonical = canonicalDecimal(new AxiomDecimal(text));
  } catch {
    return { kind: 'invalid' };
  }
  const value = asDecimalString(canonical);
  if (compareDecimalTexts(value, asDecimalString(low)) < 0) return { kind: 'range' };
  if (compareDecimalTexts(value, asDecimalString(high)) > 0) return { kind: 'range' };
  return { kind: 'value', value };
}

interface CoordinateDraft {
  readonly latitude: string;
  readonly longitude: string;
}

interface ScopedCoordinateDraft {
  readonly key: string;
  readonly sessionWriter: FieldProps['setValue'];
  readonly baseValue: WireValue | undefined;
  readonly draft: CoordinateDraft;
  readonly blurred: boolean;
}

const BLANK_COORDINATE: CoordinateDraft = Object.freeze({ latitude: '', longitude: '' });

function coordinateDraftOf(value: WireValue | undefined): CoordinateDraft {
  if (!isRecord(value)) return BLANK_COORDINATE;
  const latitude = value['latitude'];
  const longitude = value['longitude'];
  return {
    latitude: typeof latitude === 'string' ? latitude : '',
    longitude: typeof longitude === 'string' ? longitude : '',
  };
}

/** One manual latitude or longitude input registered with the enclosing form's focus chain. */
function CoordinateMemberInput({
  fieldId,
  rowKey,
  member,
  subOrder,
  memberLabel,
  accessibleLabel,
  rangeHint,
  value,
  refusal,
  refusalId,
  a11y,
  styles,
  activeTheme,
  editable,
  onChange,
  onBlur,
}: {
  readonly fieldId: string;
  readonly rowKey?: string | number;
  readonly member: 'latitude' | 'longitude';
  readonly subOrder: number;
  readonly memberLabel: string;
  readonly accessibleLabel: string;
  readonly rangeHint: string;
  readonly value: string;
  readonly refusal: string | undefined;
  readonly refusalId: string;
  readonly a11y: EntryA11y;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly editable: boolean;
  readonly onChange: (text: string) => void;
  readonly onBlur: () => void;
}): ReactElement {
  const { setInputRef, focusNext } = useInputChain(`${fieldId}:${member}`, rowKey, subOrder);
  const mergedHint = joinTokens(a11y.errorHint, refusal);
  const mergedDescribedBy = joinTokens(
    a11y.describedBy,
    refusal === undefined ? undefined : refusalId,
  );
  const inputA11y = controlA11yProps(
    {
      ...a11y.props,
      accessibilityLabel: accessibleLabel,
    },
    {
      ...(mergedHint === undefined ? {} : { errorHint: mergedHint }),
      ...(mergedDescribedBy === undefined ? {} : { describedBy: mergedDescribedBy }),
      ...(a11y.invalid === true || refusal !== undefined ? { invalid: true } : {}),
    },
  );
  return (
    <View style={styles.stack}>
      <Text style={styles.label}>{memberLabel}</Text>
      <TextInput
        {...inputA11y}
        style={styles.input}
        placeholderTextColor={activeTheme.color.muted}
        placeholder={rangeHint}
        editable={editable}
        keyboardType="numbers-and-punctuation"
        autoCapitalize="none"
        autoCorrect={false}
        testID={
          rowKey === undefined
            ? `coordinate:${fieldId}:${member}`
            : `coordinate:${fieldId}:${String(rowKey)}:${member}`
        }
        value={value}
        onChangeText={onChange}
        onBlur={onBlur}
        returnKeyType="next"
        blurOnSubmit={false}
        onSubmitEditing={() => focusNext()}
        ref={setInputRef}
      />
      {refusal === undefined ? null : (
        <Text
          style={styles.danger}
          nativeID={refusalId}
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
        >
          {refusal}
        </Text>
      )}
    </View>
  );
}

/**
 * A geographic coordinate control with manual latitude/longitude inputs, an optional host GPS
 * capture trigger, and a clear action whenever a coordinate is recorded.
 *
 * Manual latitude and longitude entry is always available on writable fields so a reader on a
 * device without location services or with denied permission can still complete the record.
 */
function PositionEntry({
  field,
  a11y,
  write,
  styles,
  activeTheme,
  rowKey,
  translate,
}: {
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  const { capturePosition } = useHostActions();
  const copy = useHostCopy();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const [scopedDraft, setScopedDraft] = useState<ScopedCoordinateDraft | undefined>(undefined);
  const inFlight = useRef(false);
  const manualEditVersion = useRef(0);
  const asyncBinding = useBindingAttempt(field.setValue, () => {
    inFlight.current = false;
    manualEditVersion.current += 1;
    setPending(false);
    setFailure(undefined);
    setScopedDraft(undefined);
  });
  const label = translate(field.descriptor.labelKey ?? field.fieldId);

  if (!field.mayWrite) return <ReadOnlyValue field={field} styles={styles} />;

  const published = coordinateDraftOf(field.value);
  const activeDraft =
    scopedDraft !== undefined &&
    scopedDraft.key === field.bindingKey &&
    scopedDraft.sessionWriter === field.setValue &&
    sameWireValue(scopedDraft.baseValue, field.value)
      ? scopedDraft
      : undefined;
  const shown = activeDraft?.draft ?? published;
  const blurred = activeDraft?.blurred === true;
  const latLabel = copy.coordinateLatitude();
  const lngLabel = copy.coordinateLongitude();
  const latParse = parseCoordinateMember(shown.latitude, LATITUDE_LOW, LATITUDE_HIGH);
  const lngParse = parseCoordinateMember(shown.longitude, LONGITUDE_LOW, LONGITUDE_HIGH);
  const latRefusal =
    latParse.kind === 'range'
      ? copy.coordinateOutOfRange(latLabel, LATITUDE_LOW, LATITUDE_HIGH)
      : latParse.kind === 'invalid' || (latParse.kind === 'partial' && blurred)
        ? copy.coordinateNotDecimal(latLabel)
        : undefined;
  const lngRefusal =
    lngParse.kind === 'range'
      ? copy.coordinateOutOfRange(lngLabel, LONGITUDE_LOW, LONGITUDE_HIGH)
      : lngParse.kind === 'invalid' || (lngParse.kind === 'partial' && blurred)
        ? copy.coordinateNotDecimal(lngLabel)
        : undefined;
  const hasRecordedValue =
    isRecord(field.value) &&
    typeof field.value['latitude'] === 'string' &&
    typeof field.value['longitude'] === 'string';

  const changeMember = (member: 'latitude' | 'longitude', text: string): void => {
    manualEditVersion.current += 1;
    const next: CoordinateDraft = { ...shown, [member]: text };
    const nextLat = parseCoordinateMember(next.latitude, LATITUDE_LOW, LATITUDE_HIGH);
    const nextLng = parseCoordinateMember(next.longitude, LONGITUDE_LOW, LONGITUDE_HIGH);
    if (nextLat.kind === 'value' && nextLng.kind === 'value') {
      const record: WireRecord = { latitude: nextLat.value, longitude: nextLng.value };
      setFailure(undefined);
      setScopedDraft({
        key: field.bindingKey,
        sessionWriter: field.setValue,
        baseValue: record,
        draft: next,
        blurred: false,
      });
      if (!sameWireValue(record, field.value)) write(record);
      return;
    }
    if (nextLat.kind === 'empty' && nextLng.kind === 'empty') {
      setScopedDraft(undefined);
      if (hasRecordedValue) write(null);
      return;
    }
    if (hasRecordedValue) {
      setScopedDraft({
        key: field.bindingKey,
        sessionWriter: field.setValue,
        baseValue: null,
        draft: next,
        blurred: false,
      });
      write(null);
      return;
    }
    setScopedDraft({
      key: field.bindingKey,
      sessionWriter: field.setValue,
      baseValue: field.value,
      draft: next,
      blurred: false,
    });
  };

  const blurMember = (): void => {
    if (latParse.kind === 'value' && lngParse.kind === 'value') {
      setScopedDraft(undefined);
    } else if (activeDraft !== undefined) {
      setScopedDraft({ ...activeDraft, blurred: true });
    }
    field.onBlur();
  };

  const clearPosition = (): void => {
    manualEditVersion.current += 1;
    setFailure(undefined);
    setScopedDraft(undefined);
    write(null);
  };

  const fail = (sentence: string, editVersion: number, attempt: number): void => {
    if (!asyncBinding.owns(attempt)) return;
    inFlight.current = false;
    setPending(false);
    if (editVersion !== manualEditVersion.current) return;
    setFailure(sentence);
  };
  const settle = (result: HostPositionResult, editVersion: number, attempt: number): void => {
    if (!asyncBinding.owns(attempt)) return;
    inFlight.current = false;
    setPending(false);
    if (editVersion !== manualEditVersion.current) return;
    switch (result.outcome) {
      case 'granted': {
        const record = canonicalPositionOf(result);
        if (record === undefined) {
          setFailure(copy.positionInvalidReading());
          return;
        }
        setFailure(undefined);
        setScopedDraft(undefined);
        write(record);
        return;
      }
      case 'denied':
        setFailure(copy.positionDenied());
        return;
      case 'unavailable':
        setFailure(copy.positionUnavailable());
        return;
      case 'timed-out':
        setFailure(copy.positionTimedOut());
        return;
      default:
        return assertNever(result);
    }
  };

  const capture = (): void => {
    if (inFlight.current || capturePosition === undefined) return;
    inFlight.current = true;
    setPending(true);
    setFailure(undefined);
    const editVersion = manualEditVersion.current;
    const attempt = asyncBinding.begin();
    const request: PositionCaptureRequest = {
      label,
      ...(field.rowKey === undefined ? {} : { rowKey: field.rowKey }),
    };
    try {
      void capturePosition(field.fieldId, request).then(
        (result) => settle(result, editVersion, attempt),
        () => {
          fail(copy.positionFailed(), editVersion, attempt);
        },
      );
    } catch {
      fail(copy.positionFailed(), editVersion, attempt);
    }
  };

  const memberAccessibleLabel = (memberName: string): string =>
    field.a11y.required
      ? `${label}: ${memberName} (${copy.requiredMarker()})`
      : `${label}: ${memberName}`;

  return (
    <View style={styles.stack}>
      {hasRecordedValue ? <ReadOnlyValue field={field} styles={styles} /> : null}
      <CoordinateMemberInput
        fieldId={field.fieldId}
        {...(rowKey === undefined ? {} : { rowKey })}
        member="latitude"
        subOrder={0}
        memberLabel={latLabel}
        accessibleLabel={memberAccessibleLabel(latLabel)}
        rangeHint={copy.coordinateRange(LATITUDE_LOW, LATITUDE_HIGH)}
        value={shown.latitude}
        refusal={latRefusal}
        refusalId={`${field.a11y.errorId}-latitude`}
        a11y={a11y}
        styles={styles}
        activeTheme={activeTheme}
        editable={field.mayWrite}
        onChange={(text) => changeMember('latitude', text)}
        onBlur={blurMember}
      />
      <CoordinateMemberInput
        fieldId={field.fieldId}
        {...(rowKey === undefined ? {} : { rowKey })}
        member="longitude"
        subOrder={1}
        memberLabel={lngLabel}
        accessibleLabel={memberAccessibleLabel(lngLabel)}
        rangeHint={copy.coordinateRange(LONGITUDE_LOW, LONGITUDE_HIGH)}
        value={shown.longitude}
        refusal={lngRefusal}
        refusalId={`${field.a11y.errorId}-longitude`}
        a11y={a11y}
        styles={styles}
        activeTheme={activeTheme}
        editable={field.mayWrite}
        onChange={(text) => changeMember('longitude', text)}
        onBlur={blurMember}
      />
      {capturePosition !== undefined || hasRecordedValue ? (
        <View style={styles.row}>
          {capturePosition === undefined ? null : (
            <Pressable
              {...controlA11yProps(a11y.props, a11y)}
              accessibilityRole="button"
              accessibilityLabel={copy.positionCapture(a11y.props.accessibilityLabel)}
              accessibilityState={{ disabled: pending, busy: pending }}
              aria-disabled={pending}
              aria-busy={pending}
              disabled={pending}
              onPress={capture}
              style={styles.option}
            >
              <Text style={styles.body}>
                {pending ? copy.positionRequesting() : copy.positionCapture(label)}
              </Text>
            </Pressable>
          )}
          {hasRecordedValue ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.positionClear(label)}
              onPress={clearPosition}
              style={styles.option}
            >
              <Text style={styles.body}>{copy.positionClear(label)}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {failure === undefined ? null : (
        <Text style={styles.danger} accessibilityRole="alert" accessibilityLiveRegion="assertive">
          {failure}
        </Text>
      )}
    </View>
  );
}

/** A list control: option toggles, a field's own domain, or comma-separated text. */
function ListEntry({
  node,
  field,
  a11y,
  write,
  styles,
  activeTheme,
  rowKey,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  const copy = useHostCopy();
  const display = useHostValueDisplay();
  const { setInputRef, focusNext } = useInputChain(node.fieldId, rowKey);
  const focusOptionRef = useFocusableControl(node.fieldId, rowKey);
  // The freeform entry is a draft until it is committed: a controlled value derived from the
  // record erases the separator on the keystroke that types it, so a second entry could never
  // be typed. Keeping the line until blur is what lets the split see both entries.
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const options = node.declaration.options;
  const source = node.declaration.optionSource;
  if (options === undefined && source?.kind === 'host') {
    return (
      <AsyncListEntry
        node={node}
        field={field}
        a11y={a11y}
        write={write}
        styles={styles}
        {...(rowKey === undefined ? {} : { rowKey })}
        translate={translate}
      />
    );
  }
  if (options === undefined && source?.kind === 'field') {
    return (
      <SourceListEntry
        node={node}
        field={field}
        a11y={a11y}
        write={write}
        styles={styles}
        {...(rowKey === undefined ? {} : { rowKey })}
        sourceFieldId={source.fieldId}
      />
    );
  }
  if (options === undefined) {
    if (node.declaration.items?.primitive !== 'string')
      return <ReadOnlyValue field={field} styles={styles} />;
    const committed = Array.isArray(field.value)
      ? field.value
          .map((entry) => renderValueText(entry, display, node.declaration.items?.primitive))
          .join(', ')
      : '';
    const text = draft ?? committed;
    const commit = (): void => {
      const entries = text
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '');
      write(entries.length === 0 ? null : entries);
      setDraft(undefined);
    };
    return (
      <TextInput
        {...controlA11yProps(a11y.props, a11y)}
        style={styles.input}
        placeholderTextColor={activeTheme.color.muted}
        editable={field.mayWrite}
        {...(node.placeholder === undefined ? {} : { placeholder: node.placeholder })}
        value={text}
        onChangeText={setDraft}
        onBlur={() => {
          commit();
          field.onBlur();
        }}
        returnKeyType="next"
        blurOnSubmit={false}
        onSubmitEditing={() => {
          commit();
          focusNext();
        }}
        ref={setInputRef}
      />
    );
  }
  const held: readonly WireValue[] = Array.isArray(field.value) ? field.value : [];
  const heldKeys = new Set(held.map((entry) => canonicalizeRestricted(entry)));
  const declaredValues = options.map((candidate) =>
    optionCodeValue(node.declaration, candidate.code),
  );
  const declaredKeys = new Set(declaredValues.map((value) => canonicalizeRestricted(value)));
  return (
    <View style={styles.row} accessibilityRole="group" {...controlA11yProps(a11y.props, a11y)}>
      {options.map((option, index) => {
        const value = declaredValues[index] ?? optionCodeValue(node.declaration, option.code);
        const selected = heldKeys.has(canonicalizeRestricted(value));
        const label = translate(option.labelKey);
        const answer = availabilityOf(
          field,
          value,
          node.label,
          label,
          translate,
          copy,
          node.declaration,
        );
        return (
          <OptionChip
            key={String(option.code)}
            role="checkbox"
            selected={selected}
            enabled={field.mayWrite}
            label={label}
            {...(answer === undefined ? {} : { answer })}
            a11y={a11y}
            {...(index === 0 ? { buttonRef: focusOptionRef } : {})}
            onPress={() => {
              const next = [
                ...held.filter((entry) => !declaredKeys.has(canonicalizeRestricted(entry))),
                ...declaredValues.filter((candidate) =>
                  sameWireValue(candidate, value)
                    ? !selected
                    : heldKeys.has(canonicalizeRestricted(candidate)),
                ),
              ];
              write(next);
            }}
            styles={styles}
          />
        );
      })}
    </View>
  );
}

/** One item in a `rank` control's offered domain. */
interface RankOption {
  readonly key: string;
  readonly value: WireValue;
  readonly label: string;
  readonly available?: boolean;
  readonly availability?: string;
}

/**
 * An ordered ranking control (`MODEL-3.1.6`), separate from unordered `multiselect`/`tags`.
 *
 * Pressing an option appends it in the respondent's chosen order (rather than rewriting to
 * declaration or source order), pressing it again removes it, and the ranked list provides move
 * up, move down, and remove controls for reordering.
 */
function RankEntry({
  node,
  field,
  a11y,
  write,
  styles,
  rowKey,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  const copy = useHostCopy();
  const options = node.declaration.options;
  const source = node.declaration.optionSource;
  if (options === undefined && source?.kind === 'field') {
    return (
      <SourceRankEntry
        node={node}
        field={field}
        a11y={a11y}
        write={write}
        styles={styles}
        {...(rowKey === undefined ? {} : { rowKey })}
        sourceFieldId={source.fieldId}
      />
    );
  }
  if (options === undefined && source?.kind === 'host') {
    return (
      <AsyncRankEntry
        node={node}
        field={field}
        a11y={a11y}
        write={write}
        styles={styles}
        {...(rowKey === undefined ? {} : { rowKey })}
        translate={translate}
      />
    );
  }
  if (options === undefined) return <ReadOnlyValue field={field} styles={styles} />;
  const domain: readonly RankOption[] = options.map((option) => {
    const value = optionCodeValue(node.declaration, option.code);
    const label = translate(option.labelKey);
    const availability = availabilityOf(
      field,
      value,
      node.label,
      label,
      translate,
      copy,
      node.declaration,
    );
    return {
      key: String(option.code),
      value,
      label,
      ...(availability === undefined ? {} : { availability }),
    };
  });
  return (
    <RankEditor
      node={node}
      field={field}
      a11y={a11y}
      domain={domain}
      write={write}
      styles={styles}
      {...(rowKey === undefined ? {} : { rowKey })}
    />
  );
}

function SourceRankEntry({
  node,
  field,
  a11y,
  write,
  styles,
  rowKey,
  sourceFieldId,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly rowKey?: string | number;
  readonly sourceFieldId: string;
}): ReactElement {
  const source = useField(sourceFieldId);
  const display = useHostValueDisplay();
  const items: readonly WireValue[] = Array.isArray(source.value) ? source.value : [];
  const domain: readonly RankOption[] = items.map((value, index) => ({
    key: `${String(index)}:${canonicalizeRestricted(value)}`,
    value,
    label: renderValueText(value, display, node.declaration.items?.primitive),
  }));
  return (
    <RankEditor
      node={node}
      field={field}
      a11y={a11y}
      domain={domain}
      write={write}
      styles={styles}
      {...(rowKey === undefined ? {} : { rowKey })}
    />
  );
}

function AsyncRankEntry({
  node,
  field,
  a11y,
  write,
  styles,
  rowKey,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  const pages = useAsyncOptions(node.fieldId, rowKey);
  const copy = useHostCopy();
  const display = useHostValueDisplay();
  const items = deduplicateOptionItems(pages.items);
  const domain: readonly RankOption[] = items.map((item) => {
    const label =
      item.labelKey === ''
        ? renderValueText(item.value, display, node.declaration.items?.primitive)
        : translate(item.labelKey);
    const itemUnavailable = hostItemUnavailableReason(item, label, translate, copy);
    const availability =
      availabilityOf(field, item.value, node.label, label, translate, copy, node.declaration) ??
      itemUnavailable;
    return {
      key: canonicalizeRestricted(item.value),
      value: item.value,
      label,
      available: item.available !== false,
      ...(availability === undefined ? {} : { availability }),
    };
  });
  return (
    <>
      <RankEditor
        node={node}
        field={field}
        a11y={a11y}
        domain={domain}
        write={write}
        styles={styles}
        {...(rowKey === undefined ? {} : { rowKey })}
      />
      <OptionPagesStatus node={node} pages={pages} styles={styles} translate={translate} />
    </>
  );
}

/** Presentational editor for an ordered ranking: option toggles plus move up/down/remove. */
function RankEditor({
  node,
  field,
  a11y,
  domain,
  write,
  styles,
  rowKey,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly domain: readonly RankOption[];
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly rowKey?: string | number;
}): ReactElement {
  const copy = useHostCopy();
  const display = useHostValueDisplay();
  const focusOptionRef = useFocusableControl(node.fieldId, rowKey);
  const chosen: readonly WireValue[] = Array.isArray(field.value) ? field.value : [];
  const isChosen = (value: WireValue): boolean =>
    chosen.some((entry) => sameWireValue(entry, value));
  const toggle = (value: WireValue): void => {
    if (isChosen(value)) {
      write(chosen.filter((entry) => !sameWireValue(entry, value)));
      return;
    }
    // Append in respondent press order rather than sorting by declaration/source order.
    write([...chosen, value]);
  };
  const move = (index: number, delta: -1 | 1): void => {
    const target = index + delta;
    if (target < 0 || target >= chosen.length) return;
    const next = [...chosen];
    const moved = next.splice(index, 1)[0];
    if (moved === undefined) return;
    next.splice(target, 0, moved);
    write(next);
  };
  const labelFor = (value: WireValue): string =>
    domain.find((item) => sameWireValue(item.value, value))?.label ??
    renderValueText(value, display, node.declaration.items?.primitive);
  return (
    <View style={styles.stack} accessibilityRole="group" {...controlA11yProps(a11y.props, a11y)}>
      <View style={styles.row}>
        {domain.map((item, index) => {
          const selected = isChosen(item.value);
          const itemAvailable = item.available !== false;
          return (
            <OptionChip
              key={item.key}
              role="checkbox"
              selected={selected}
              enabled={field.mayWrite && itemAvailable}
              label={item.label}
              {...(item.availability === undefined ? {} : { answer: item.availability })}
              a11y={a11y}
              {...(index === 0 ? { buttonRef: focusOptionRef } : {})}
              onPress={() => {
                if (itemAvailable) toggle(item.value);
              }}
              styles={styles}
            />
          );
        })}
      </View>
      {chosen.length === 0 ? null : (
        <View style={styles.stack}>
          {chosen.map((value, index) => {
            const itemLabel = labelFor(value);
            const canMoveUp = field.enabled && index > 0;
            const canMoveDown = field.enabled && index < chosen.length - 1;
            return (
              <View key={canonicalizeRestricted(value)} style={styles.row}>
                <Text style={styles.body}>{`${String(index + 1)}. ${itemLabel}`}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={copy.rankMoveUp(itemLabel)}
                  accessibilityState={{ disabled: !canMoveUp }}
                  aria-disabled={!canMoveUp}
                  disabled={!canMoveUp}
                  onPress={() => move(index, -1)}
                  style={styles.option}
                >
                  <Text style={styles.body}>{copy.rankMoveUp(itemLabel)}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={copy.rankMoveDown(itemLabel)}
                  accessibilityState={{ disabled: !canMoveDown }}
                  aria-disabled={!canMoveDown}
                  disabled={!canMoveDown}
                  onPress={() => move(index, 1)}
                  style={styles.option}
                >
                  <Text style={styles.body}>{copy.rankMoveDown(itemLabel)}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={copy.rankRemove(itemLabel)}
                  accessibilityState={{ disabled: !field.enabled }}
                  aria-disabled={!field.enabled}
                  disabled={!field.enabled}
                  onPress={() => write(chosen.filter((_, at) => at !== index))}
                  style={styles.option}
                >
                  <Text style={styles.body}>{copy.rankRemove(itemLabel)}</Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

/** A multiple selection whose domain arrives through the shared paged option machine. */
function AsyncListEntry({
  node,
  field,
  a11y,
  write,
  styles,
  rowKey,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly rowKey?: string | number;
  readonly translate: RenderTranslate;
}): ReactElement {
  const pages = useAsyncOptions(node.fieldId, rowKey);
  const copy = useHostCopy();
  const display = useHostValueDisplay();
  const focusOptionRef = useFocusableControl(node.fieldId, rowKey);
  const items = deduplicateOptionItems(pages.items);
  const held: readonly WireValue[] = Array.isArray(field.value) ? field.value : [];
  const toggle = (value: WireValue): void => {
    const selected = held.some((entry) => sameWireValue(entry, value));
    const painted = new Set(items.map((item) => canonicalizeRestricted(item.value)));
    const next = [
      // A page is a window onto the domain, not the whole record: values outside it were not
      // toggled and keep their existing order ahead of the painted entries' declaration order.
      ...held.filter((entry) => !painted.has(canonicalizeRestricted(entry))),
      ...items
        .filter((item) =>
          sameWireValue(item.value, value)
            ? !selected
            : held.some((entry) => sameWireValue(entry, item.value)),
        )
        .map((item) => item.value),
    ];
    write(next);
  };
  return (
    <View style={styles.row} accessibilityRole="group" {...controlA11yProps(a11y.props, a11y)}>
      {items.map((item, index) => {
        const selected = held.some((entry) => sameWireValue(entry, item.value));
        const label =
          item.labelKey === ''
            ? renderValueText(item.value, display, node.declaration.items?.primitive)
            : translate(item.labelKey);
        const itemUnavailable = hostItemUnavailableReason(item, label, translate, copy);
        const answer =
          availabilityOf(field, item.value, node.label, label, translate, copy, node.declaration) ??
          itemUnavailable;
        const itemAvailable = item.available !== false;
        return (
          <OptionChip
            key={canonicalizeRestricted(item.value)}
            role="checkbox"
            selected={selected}
            enabled={field.mayWrite && itemAvailable}
            label={label}
            {...(answer === undefined ? {} : { answer })}
            a11y={a11y}
            {...(index === 0 ? { buttonRef: focusOptionRef } : {})}
            onPress={() => {
              if (itemAvailable) toggle(item.value);
            }}
            styles={styles}
          />
        );
      })}
      <OptionPagesStatus node={node} pages={pages} styles={styles} translate={translate} />
    </View>
  );
}

/**
 * A list whose domain is another field's recorded array.
 *
 * The values are read through the same binding the source control writes, so a value the person
 * typed in the source field is an option here immediately. The result is built in the source's
 * order, which is what makes a `rank` an order the person can express without a separate
 * reordering gesture: the domain is the ranking.
 */
function SourceListEntry({
  node,
  field,
  a11y,
  write,
  styles,
  rowKey,
  sourceFieldId,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly rowKey?: string | number;
  readonly sourceFieldId: string;
}): ReactElement {
  const source = useField(sourceFieldId);
  const display = useHostValueDisplay();
  const focusOptionRef = useFocusableControl(node.fieldId, rowKey);
  const items: readonly WireValue[] = Array.isArray(source.value) ? source.value : [];
  const chosen: readonly WireValue[] = Array.isArray(field.value) ? field.value : [];
  const isChosen = (value: WireValue): boolean =>
    chosen.some((entry) => sameWireValue(entry, value));
  const toggle = (value: WireValue): void => {
    const selected = isChosen(value);
    const next = items.filter((item) => (sameWireValue(item, value) ? !selected : isChosen(item)));
    write(next);
  };
  return (
    <View style={styles.row} accessibilityRole="group" {...controlA11yProps(a11y.props, a11y)}>
      {items.map((value, index) => {
        const selected = isChosen(value);
        return (
          <OptionChip
            key={`${String(index)}:${canonicalizeRestricted(value)}`}
            role="checkbox"
            selected={selected}
            enabled={field.mayWrite}
            label={renderValueText(value, display, node.declaration.items?.primitive)}
            a11y={a11y}
            {...(index === 0 ? { buttonRef: focusOptionRef } : {})}
            onPress={() => toggle(value)}
            styles={styles}
          />
        );
      })}
    </View>
  );
}

/** One quantity's committed wire value, or `undefined` when the binding holds none. */
function quantityOf(
  value: WireValue | undefined,
): { readonly value: string; readonly unit: string } | undefined {
  if (!isRecord(value)) return undefined;
  const text = value['value'];
  const unit = value['unit'];
  return typeof text === 'string' && typeof unit === 'string' ? { value: text, unit } : undefined;
}

/** The numeric entry a quantity buffer holds: a value, a prefix of one, or why it is neither. */
type QuantityDraft =
  | { readonly kind: 'empty' }
  | { readonly kind: 'value'; readonly text: string }
  | { readonly kind: 'partial' }
  | {
      readonly kind: 'invalid';
      readonly reason: BufferRefusalReason;
      readonly params?: Readonly<Record<string, string | number>>;
    };

/** Local edits retired when their binding resets or is replaced. */
interface QuantityEntryDraft {
  readonly key: string;
  readonly sessionWriter: FieldProps['setValue'];
  readonly text: string | undefined;
  readonly unit: string | undefined;
}

/**
 * A quantity's numeric entry, parsed and canonicalised before it reaches the session.
 *
 * A quantity is one value with two members, so the buffer owns the number and the field owns the
 * unit. `AxiomDecimal` is the same constructor the evaluator uses; canonicalising through it
 * means `01.50` and `1.5` are one stored value rather than two, and a magnitude beyond the
 * declared scale is refused instead of rounded (`MODEL-2.1.21`).
 */
function parseQuantityDraft(text: string, scale: number): QuantityDraft {
  const trimmed = text.trim();
  if (trimmed === '') return { kind: 'empty' };
  // A sign or a point is the prefix of a number, not a refusal: a buffer that announced an error
  // for the first keystroke of `-12` would be hostile.
  if (trimmed === '-' || trimmed === '.' || trimmed === '-.') return { kind: 'partial' };
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    return { kind: 'invalid', reason: 'buffer.decimal.digits' };
  }
  let canonical: string;
  try {
    canonical = canonicalDecimal(new AxiomDecimal(trimmed));
  } catch {
    return { kind: 'invalid', reason: 'buffer.decimal.not_canonical' };
  }
  const dot = canonical.indexOf('.');
  const fraction = dot < 0 ? 0 : canonical.length - dot - 1;
  if (fraction > scale) {
    return { kind: 'invalid', reason: 'buffer.money.scale_exceeded', params: { scale } };
  }
  return { kind: 'value', text: canonical };
}

/**
 * A quantity: a numeric buffer and the declared unit selector beside it.
 *
 * The buffer keeps the keystrokes the field cannot store yet, so a partial entry such as `-` is
 * visible without being written. A valid entry writes the quantity on the spot; the unit selector
 * writes the same amount under the chosen unit, because v1 defines no conversion and the two
 * members are one value.
 */
function QuantityEntry({
  node,
  field,
  a11y,
  write,
  styles,
  activeTheme,
  rowKey,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
}): ReactElement {
  const copy = useHostCopy();
  const { setInputRef, focusNext } = useInputChain(node.fieldId, rowKey);
  const scale = node.declaration.scale ?? 0;
  const units = node.declaration.units ?? [];
  const committed = quantityOf(field.value);
  const [draft, setDraft] = useState<QuantityEntryDraft | undefined>(undefined);
  const scoped =
    draft?.key === field.bindingKey && draft.sessionWriter === field.setValue ? draft : undefined;
  const entry = scoped?.text;
  const parsed = entry === undefined ? undefined : parseQuantityDraft(entry, scale);
  const failure = parsed?.kind === 'invalid' ? parsed : undefined;
  const text = entry ?? committed?.value ?? '';
  const unit = scoped?.unit ?? committed?.unit ?? units[0] ?? '';
  const failureText =
    failure === undefined ? undefined : copy.buffer(failure.reason, failure.params);
  const failureId = failure === undefined ? undefined : `${field.a11y.errorId}-quantity`;
  const mergedHint = joinTokens(a11y.errorHint, failureText);
  const mergedDescribedBy = joinTokens(a11y.describedBy, failureId);
  const quantityA11y: EntryA11y = {
    props: a11y.props,
    ...(mergedHint === undefined ? {} : { errorHint: mergedHint }),
    ...(mergedDescribedBy === undefined ? {} : { describedBy: mergedDescribedBy }),
    ...(a11y.invalid === true || failure !== undefined ? { invalid: true } : {}),
  };
  const inputA11y = controlA11yProps(a11y.props, quantityA11y);
  const apply = (nextText: string, nextUnit: string): void => {
    const next = parseQuantityDraft(nextText, scale);
    if (next.kind === 'partial' || next.kind === 'invalid') return;
    if (next.kind === 'empty') {
      write(null);
      return;
    }
    const value: Record<string, WireValue> = { value: next.text, unit: nextUnit };
    write(value);
  };
  const commitDraft = (): void => {
    if (scoped === undefined || entry === undefined || parsed?.kind === 'invalid') return;
    setDraft(
      scoped.unit === undefined
        ? undefined
        : {
            key: field.bindingKey,
            sessionWriter: field.setValue,
            text: undefined,
            unit: scoped.unit,
          },
    );
  };
  return (
    <>
      <View style={styles.row}>
        <TextInput
          {...inputA11y}
          style={styles.input}
          placeholderTextColor={activeTheme.color.muted}
          editable={field.mayWrite}
          keyboardType={node.hints.native.keyboardType}
          {...(node.placeholder === undefined ? {} : { placeholder: node.placeholder })}
          value={text}
          onChangeText={(next) => {
            setDraft({
              key: field.bindingKey,
              sessionWriter: field.setValue,
              text: next,
              unit: scoped?.unit,
            });
            apply(next, unit);
          }}
          onBlur={() => {
            commitDraft();
            field.onBlur();
          }}
          returnKeyType="next"
          blurOnSubmit={false}
          onSubmitEditing={() => {
            commitDraft();
            focusNext();
          }}
          ref={setInputRef}
        />
        <View
          style={styles.row}
          accessibilityRole="radiogroup"
          accessibilityLabel={a11y.props.accessibilityLabel}
          accessibilityState={{ disabled: !field.mayWrite }}
          aria-disabled={!field.mayWrite}
        >
          {units.map((candidate) => {
            const selected = candidate === unit;
            return (
              <OptionChip
                key={candidate}
                role="radio"
                selected={selected}
                enabled={field.mayWrite}
                label={candidate}
                a11y={quantityA11y}
                onPress={() => {
                  const amount =
                    parsed?.kind === 'value'
                      ? parsed.text
                      : parsed?.kind === 'empty'
                        ? undefined
                        : committed?.value;
                  setDraft({
                    key: field.bindingKey,
                    sessionWriter: field.setValue,
                    text: entry,
                    unit: candidate,
                  });
                  if (amount !== undefined) {
                    const value: Record<string, WireValue> = { value: amount, unit: candidate };
                    write(value);
                  }
                }}
                styles={styles}
              />
            );
          })}
        </View>
      </View>
      {failureText === undefined ? null : (
        <Text
          style={styles.danger}
          {...(failureId === undefined ? {} : { nativeID: failureId })}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          {failureText}
        </Text>
      )}
    </>
  );
}

/**
 * How one duration text entry reads against the declaration: a whole number of units, at least
 * zero.
 *
 * `partial` is an entry the wire cannot hold yet and the reader is still typing (a lone `+`);
 * `invalid` is one the record may never take, and it names the reason so the control can state it.
 */
type DurationParse =
  | { readonly kind: 'empty' }
  | { readonly kind: 'partial' }
  | { readonly kind: 'value'; readonly amount: number }
  | {
      readonly kind: 'invalid';
      readonly reason: BufferRefusalReason | ExtraBufferReason;
      readonly params?: BufferParams;
    };

/** Text typed over one binding in one session; a reset replaces the writer and retires the draft. */
interface DurationDraft {
  readonly key: string;
  readonly text: string;
  readonly sessionWriter: FieldProps['setValue'];
}

/**
 * Reads one duration entry, refusing a fractional or negative amount rather than discarding it.
 *
 * The refusal keys are the buffered layer's own, so a duration states what a money or quantity
 * entry states in the same words instead of inventing a second vocabulary for one defect.
 */
function parseDurationAmount(raw: string): DurationParse {
  const trimmed = raw.trim();
  if (trimmed === '') return { kind: 'empty' };
  if (trimmed === '+') return { kind: 'partial' };
  const body = trimmed.startsWith('+') ? trimmed.slice(1) : trimmed;
  if (body.startsWith('-')) {
    return { kind: 'invalid', reason: 'buffer.integer.minimum', params: { minimum: 0 } };
  }
  if (/^[0-9]*[.,][0-9]*$/u.test(body)) {
    return { kind: 'invalid', reason: 'buffer.integer.no_point' };
  }
  if (!/^[0-9]+$/u.test(body)) {
    return { kind: 'invalid', reason: 'buffer.integer.digits' };
  }
  const amount = Number(body);
  if (!Number.isSafeInteger(amount)) {
    return { kind: 'invalid', reason: 'buffer.integer.not_safe' };
  }
  return { kind: 'value', amount };
}

/**
 * A duration: one whole amount in the unit the declaration names.
 *
 * The wire value is `{ amount, unit }` and the unit is the field's, so the entry writes both
 * members and never a bare number. The text is a draft held beside the binding it was typed for:
 * an amount the declaration cannot hold (`1.5`, `-3`, or a paste of either) stays exactly as typed
 * with the localized refusal under it, because a controlled input that reverted to the committed
 * amount on every keystroke is what let a fractional entry read back as ten times the amount.
 * A whole number is written on the keystroke that completes it.
 */
function DurationEntry({
  node,
  field,
  a11y,
  write,
  styles,
  activeTheme,
  rowKey,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
}): ReactElement {
  const copy = useHostCopy();
  const record = isRecord(field.value) ? field.value : undefined;
  const committed =
    record !== undefined && typeof record['amount'] === 'number' ? record['amount'] : undefined;
  const unit = node.declaration.unit ?? 'minutes';
  const unitLabel = copy.durationUnit(unit);
  const { setInputRef, focusNext } = useInputChain(node.fieldId, rowKey);
  const [draft, setDraft] = useState<DurationDraft | undefined>(undefined);
  const text =
    draft !== undefined && draft.key === field.bindingKey && draft.sessionWriter === field.setValue
      ? draft.text
      : committed === undefined
        ? ''
        : String(committed);
  const parsed = parseDurationAmount(text);
  const parseErrorText =
    parsed.kind === 'invalid' ? copy.buffer(parsed.reason, parsed.params) : undefined;
  const parseErrorId = parseErrorText === undefined ? undefined : `${field.a11y.errorId}-duration`;
  const mergedHint = joinTokens(a11y.errorHint, parseErrorText);
  const mergedDescribedBy = joinTokens(a11y.describedBy, parseErrorId);
  const inputA11y = controlA11yProps(a11y.props, {
    ...(mergedHint === undefined ? {} : { errorHint: mergedHint }),
    ...(mergedDescribedBy === undefined ? {} : { describedBy: mergedDescribedBy }),
    ...(a11y.invalid === true || parseErrorText !== undefined ? { invalid: true } : {}),
  });
  const commit = (raw: string): void => {
    const next = parseDurationAmount(raw);
    if (next.kind === 'empty') {
      if (committed !== undefined) write(null);
      setDraft(undefined);
      return;
    }
    if (next.kind === 'value') {
      if (next.amount !== committed) write({ amount: next.amount, unit });
      // A spelling the canonical text does not state (`090`, `+7`) stays as typed until the reader
      // leaves the field, so an entry is never rewritten under their cursor.
      setDraft(
        raw === String(next.amount)
          ? undefined
          : { key: field.bindingKey, text: raw, sessionWriter: field.setValue },
      );
      return;
    }
    setDraft({ key: field.bindingKey, text: raw, sessionWriter: field.setValue });
  };
  return (
    <>
      <View style={styles.row}>
        <TextInput
          {...inputA11y}
          style={styles.input}
          placeholderTextColor={activeTheme.color.muted}
          editable={field.mayWrite}
          keyboardType={node.hints.native.keyboardType}
          {...(node.placeholder === undefined ? {} : { placeholder: node.placeholder })}
          value={text}
          onChangeText={commit}
          onBlur={() => {
            // The visit is recorded whether or not the entry was a value: the refusal is painted
            // either way and must not keep the touched state from showing.
            commit(text);
            if (parsed.kind === 'value') setDraft(undefined);
            field.onBlur();
          }}
          returnKeyType="next"
          blurOnSubmit={false}
          onSubmitEditing={() => {
            commit(text);
            focusNext();
          }}
          ref={setInputRef}
        />
        <Text style={styles.currency}>{unitLabel}</Text>
      </View>
      {parseErrorText === undefined ? null : (
        <Text
          style={styles.danger}
          {...(parseErrorId === undefined ? {} : { nativeID: parseErrorId })}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          {parseErrorText}
        </Text>
      )}
    </>
  );
}

/** The text an address value shows in the one-line entry, or empty while it is incomplete. */
type AddressMember = 'line1' | 'line2' | 'city' | 'region' | 'postalCode' | 'country';

interface AddressDraft {
  readonly line1: string;
  readonly line2: string;
  readonly city: string;
  readonly region: string;
  readonly postalCode: string;
  readonly country: string;
}

const BLANK_ADDRESS: AddressDraft = Object.freeze({
  line1: '',
  line2: '',
  city: '',
  region: '',
  postalCode: '',
  country: '',
});

/** Extracts all six declared address members from a wire record, reading non-strings as empty. */
function addressDraftOf(value: WireValue | undefined): AddressDraft {
  if (!isRecord(value)) return BLANK_ADDRESS;
  const member = (key: AddressMember): string => {
    const held = value[key];
    return typeof held === 'string' ? held : '';
  };
  return {
    line1: member('line1'),
    line2: member('line2'),
    city: member('city'),
    region: member('region'),
    postalCode: member('postalCode'),
    country: member('country'),
  };
}

/**
 * Builds the closed six-member `address` wire record, or `undefined` while incomplete.
 *
 * Empty optional members (`line2`, `region`, `postalCode`) are omitted rather than written as
 * empty strings, matching `packages/web/src/address.tsx` and `MODEL-2.1.25`.
 */
function addressRecordOf(draft: AddressDraft): WireRecord | undefined {
  const line1 = draft.line1.trim();
  const line2 = draft.line2.trim();
  const city = draft.city.trim();
  const region = draft.region.trim();
  const postalCode = draft.postalCode.trim();
  const country = draft.country.trim().toUpperCase();
  if (line1 === '' || city === '' || !COUNTRY_CODE_PATTERN.test(country)) {
    return undefined;
  }
  return {
    line1,
    city,
    country,
    ...(line2 === '' ? {} : { line2 }),
    ...(region === '' ? {} : { region }),
    ...(postalCode === '' ? {} : { postalCode }),
  };
}

/**
 * Local in-progress address draft scoped to the committed value and session writer it was typed
 * over.
 *
 * Kept in an external store (`createAddressDraftStore`) rather than React state so a committed
 * external `setValue` or `reset` can retire a stale draft silently in `useEffect` without a
 * render-phase write or a `setState`-in-effect re-render, preventing a later `setValue(null)` or
 * `removeValue` from resurrecting an abandoned draft.
 */
interface ScopedAddressDraft {
  readonly baseValue: WireValue | undefined;
  readonly sessionWriter: FieldProps['setValue'];
  readonly draft: AddressDraft;
}

interface AddressDraftStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly snapshot: () => ScopedAddressDraft | undefined;
  readonly set: (next: ScopedAddressDraft | undefined) => void;
  readonly retireIfStale: (
    sessionWriter: FieldProps['setValue'],
    value: WireValue | undefined,
  ) => void;
}

function createAddressDraftStore(): AddressDraftStore {
  let held: ScopedAddressDraft | undefined = undefined;
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return (): void => {
        listeners.delete(listener);
      };
    },
    snapshot: () => held,
    set: (next) => {
      if (held === next) return;
      held = next;
      for (const listener of listeners) listener();
    },
    retireIfStale: (sessionWriter, value) => {
      if (
        held !== undefined &&
        (held.sessionWriter !== sessionWriter || !sameWireValue(held.baseValue, value))
      ) {
        // The committed render already derived `draft = undefined` from the mismatch, so clearing
        // without notifying listeners retires the stale draft with zero extra render.
        held = undefined;
      }
    },
  };
}

type AddressLabelKey =
  | 'addressLine1'
  | 'addressLine2'
  | 'addressCity'
  | 'addressRegion'
  | 'addressPostalCode'
  | 'addressCountry';

interface AddressMemberSpec {
  readonly member: AddressMember;
  readonly labelKey: AddressLabelKey;
  readonly required: boolean;
  readonly autoCapitalize: 'none' | 'sentences' | 'words' | 'characters';
}

const ADDRESS_MEMBER_SPECS: readonly AddressMemberSpec[] = Object.freeze([
  { member: 'line1', labelKey: 'addressLine1', required: true, autoCapitalize: 'words' },
  { member: 'line2', labelKey: 'addressLine2', required: false, autoCapitalize: 'words' },
  { member: 'city', labelKey: 'addressCity', required: true, autoCapitalize: 'words' },
  { member: 'region', labelKey: 'addressRegion', required: false, autoCapitalize: 'words' },
  {
    member: 'postalCode',
    labelKey: 'addressPostalCode',
    required: false,
    autoCapitalize: 'characters',
  },
  {
    member: 'country',
    labelKey: 'addressCountry',
    required: true,
    autoCapitalize: 'characters',
  },
]);

function AddressMemberInput({
  fieldId,
  rowKey,
  member,
  memberIndex,
  label,
  accessibleLabel,
  value,
  editable,
  a11y,
  styles,
  activeTheme,
  autoCapitalize,
  onChange,
  onBlur,
}: {
  readonly fieldId: string;
  readonly rowKey?: string | number;
  readonly member: AddressMember;
  readonly memberIndex: number;
  readonly label: string;
  readonly accessibleLabel: string;
  readonly value: string;
  readonly editable: boolean;
  readonly a11y: EntryA11y;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly autoCapitalize: 'none' | 'sentences' | 'words' | 'characters';
  readonly onChange: (text: string) => void;
  readonly onBlur: () => void;
}): ReactElement {
  const { setInputRef, focusNext } = useInputChain(`${fieldId}:${member}`, rowKey, memberIndex);
  return (
    <View style={styles.stack}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        {...controlA11yProps(a11y.props, a11y)}
        style={styles.input}
        placeholderTextColor={activeTheme.color.muted}
        accessibilityLabel={accessibleLabel}
        testID={
          rowKey === undefined
            ? `address:${fieldId}:${member}`
            : `address:${fieldId}:${String(rowKey)}:${member}`
        }
        editable={editable}
        autoCapitalize={autoCapitalize}
        value={value}
        onChangeText={onChange}
        onBlur={onBlur}
        returnKeyType="next"
        blurOnSubmit={false}
        onSubmitEditing={() => focusNext()}
        ref={setInputRef}
      />
    </View>
  );
}

/**
 * All six declared members of an `address` record (`line1`, `line2`, `city`, `region`,
 * `postalCode`, `country`), matching `packages/web/src/address.tsx`.
 *
 * Focus and blur without edits preserves existing optional members (`line2`, `region`,
 * `postalCode`) and writes nothing; unchanged records are skipped via `sameWireValue`.
 */
function AddressEntry({
  node,
  field,
  a11y,
  write,
  styles,
  activeTheme,
  rowKey,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
}): ReactElement {
  const copy = useHostCopy();
  const published = addressDraftOf(field.value);
  const [draftStore] = useState(createAddressDraftStore);
  const scoped = useSyncExternalStore(
    draftStore.subscribe,
    draftStore.snapshot,
    draftStore.snapshot,
  );
  const draft =
    scoped !== undefined &&
    scoped.sessionWriter === field.setValue &&
    sameWireValue(scoped.baseValue, field.value)
      ? scoped.draft
      : undefined;
  useEffect(() => {
    draftStore.retireIfStale(field.setValue, field.value);
  }, [draftStore, field.setValue, field.value]);
  const shown = draft ?? published;
  const change = (member: AddressMember, text: string): void => {
    const next: AddressDraft = { ...shown, [member]: text };
    const record = addressRecordOf(next);
    if (record !== undefined) {
      if (!sameWireValue(record, field.value)) {
        draftStore.set({ baseValue: record, sessionWriter: field.setValue, draft: next });
        write(record);
      } else {
        draftStore.set({ baseValue: field.value, sessionWriter: field.setValue, draft: next });
      }
      return;
    }
    if (addressRecordOf(published) !== undefined) {
      draftStore.set({ baseValue: null, sessionWriter: field.setValue, draft: next });
      write(null);
      return;
    }
    draftStore.set({ baseValue: field.value, sessionWriter: field.setValue, draft: next });
  };
  const blur = (): void => {
    if (addressRecordOf(shown) !== undefined) draftStore.set(undefined);
    field.onBlur();
  };
  return (
    <View
      style={styles.stack}
      accessibilityRole="group"
      accessibilityLabel={a11y.props.accessibilityLabel}
    >
      {ADDRESS_MEMBER_SPECS.map((spec, memberIndex) => {
        const memberLabel = copy[spec.labelKey]();
        return (
          <AddressMemberInput
            key={spec.member}
            fieldId={node.fieldId}
            {...(rowKey === undefined ? {} : { rowKey })}
            member={spec.member}
            memberIndex={memberIndex}
            label={memberLabel}
            accessibleLabel={
              field.a11y.required && spec.required
                ? `${node.label}: ${memberLabel} (${copy.requiredMarker()})`
                : `${node.label}: ${memberLabel}`
            }
            value={shown[spec.member]}
            editable={field.mayWrite}
            a11y={a11y}
            styles={styles}
            activeTheme={activeTheme}
            autoCapitalize={spec.autoCapitalize}
            onChange={(text) => change(spec.member, text)}
            onBlur={blur}
          />
        );
      })}
    </View>
  );
}

type TemporalParse =
  | { readonly kind: 'empty' }
  | { readonly kind: 'partial' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'value'; readonly value: string };

interface TemporalDraft {
  readonly key: string;
  readonly sessionWriter: FieldProps['setValue'];
  readonly text: string;
  readonly committed: boolean;
}

/** Whether `text` is a valid non-empty prefix of `HH:MM` or `HH:MM:SS`. */
function isTimePrefix(text: string): boolean {
  switch (text.length) {
    case 1:
      return /^[0-2]$/u.test(text);
    case 2:
      return /^(?:[01][0-9]|2[0-3])$/u.test(text);
    case 3:
      return /^(?:[01][0-9]|2[0-3]):$/u.test(text);
    case 4:
      return /^(?:[01][0-9]|2[0-3]):[0-5]$/u.test(text);
    case 5:
      return /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/u.test(text);
    case 6:
      return /^(?:[01][0-9]|2[0-3]):[0-5][0-9]:$/u.test(text);
    case 7:
      return /^(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5]$/u.test(text);
    default:
      return false;
  }
}

/** Parses a local time draft without throwing on intermediate keystrokes. */
function parseTimeDraft(raw: string): TemporalParse {
  const trimmed = raw.trim();
  if (trimmed === '') return { kind: 'empty' };
  if (TIME_PATTERN.test(trimmed)) {
    const parts = trimmed.split(':');
    const canonical = formatClockTime({
      hours: Number(parts[0]),
      minutes: Number(parts[1]),
      seconds: parts[2] === undefined ? 0 : Number(parts[2]),
    });
    try {
      parseClockTime(canonical);
      return { kind: 'value', value: canonical };
    } catch {
      return { kind: 'invalid' };
    }
  }
  return isTimePrefix(trimmed) ? { kind: 'partial' } : { kind: 'invalid' };
}

/** Whether `text` is a valid non-empty prefix of `YYYY-MM-DDTHH:mm:ss.sssZ`. */
function isInstantPrefix(text: string): boolean {
  if (text.length === 0 || text.length > 24) return false;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index] ?? '';
    if (index === 4 || index === 7) {
      if (ch !== '-') return false;
    } else if (index === 10) {
      if (ch !== 'T') return false;
    } else if (index === 13 || index === 16) {
      if (ch !== ':') return false;
    } else if (index === 19) {
      if (ch !== '.' && ch !== 'Z') return false;
      if (ch === 'Z' && text.length > 20) return false;
    } else if (index === 23) {
      if (ch !== 'Z') return false;
    } else if (!/^[0-9]$/u.test(ch)) {
      return false;
    }
  }
  if (text.length >= 6 && !/^[01]$/u.test(text[5] ?? '')) return false;
  if (text.length >= 7) {
    const month = Number(text.slice(5, 7));
    if (month < 1 || month > 12) return false;
  }
  if (text.length >= 9 && !/^[0-3]$/u.test(text[8] ?? '')) return false;
  if (text.length >= 10 && tryParsePlainDate(text.slice(0, 10)) === undefined) return false;
  if (text.length >= 12 && !/^[0-2]$/u.test(text[11] ?? '')) return false;
  if (text.length >= 13) {
    const hour = Number(text.slice(11, 13));
    if (hour > 23) return false;
  }
  if (text.length >= 15 && !/^[0-5]$/u.test(text[14] ?? '')) return false;
  if (text.length >= 18 && !/^[0-5]$/u.test(text[17] ?? '')) return false;
  return true;
}

const WHOLE_SECOND_INSTANT = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\dZ$/u;

/** Parses a UTC instant draft without throwing on intermediate keystrokes. */
function parseInstantDraft(raw: string): TemporalParse {
  const trimmed = raw.trim();
  if (trimmed === '') return { kind: 'empty' };
  const candidate = WHOLE_SECOND_INSTANT.test(trimmed) ? `${trimmed.slice(0, -1)}.000Z` : trimmed;
  try {
    return { kind: 'value', value: parseInstant(candidate) };
  } catch {
    return isInstantPrefix(trimmed) ? { kind: 'partial' } : { kind: 'invalid' };
  }
}

/**
 * Buffered entry for `time` (`HH:MM` / `HH:MM:SS`) and `datetime` (`YYYY-MM-DDTHH:mm:ss.sssZ`).
 *
 * Intermediate keystrokes stay in the local draft without hitting the wire validator, complete
 * spellings write canonically immediately, emptying clears to `null`, and invalid or blurred
 * incomplete drafts paint an inline refusal without erasing what the user typed.
 */
function TemporalEntry({
  node,
  field,
  a11y,
  write,
  styles,
  activeTheme,
  rowKey,
  kind,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly write: (value: WireValue) => void;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
  readonly kind: 'time' | 'instant';
}): ReactElement {
  const copy = useHostCopy();
  const { setInputRef, focusNext } = useInputChain(node.fieldId, rowKey);
  const [draft, setDraft] = useState<TemporalDraft | undefined>(undefined);
  const scoped =
    draft !== undefined && draft.key === field.bindingKey && draft.sessionWriter === field.setValue
      ? draft
      : undefined;
  const committed = typeof field.value === 'string' ? field.value : '';
  const text = scoped === undefined ? committed : scoped.text;
  const parse = kind === 'time' ? parseTimeDraft : parseInstantDraft;
  const parsed = parse(text);
  const showFormatError =
    parsed.kind === 'invalid' || (parsed.kind === 'partial' && scoped?.committed === true);
  const formatErrorText = showFormatError
    ? kind === 'time'
      ? copy.timeFormat()
      : copy.instantFormat()
    : undefined;
  const formatErrorId = formatErrorText === undefined ? undefined : `${field.a11y.errorId}-${kind}`;
  const mergedHint = joinTokens(a11y.errorHint, formatErrorText);
  const mergedDescribedBy = joinTokens(a11y.describedBy, formatErrorId);
  const inputA11y = controlA11yProps(a11y.props, {
    ...(mergedHint === undefined ? {} : { errorHint: mergedHint }),
    ...(mergedDescribedBy === undefined ? {} : { describedBy: mergedDescribedBy }),
    ...(a11y.invalid === true || formatErrorText !== undefined ? { invalid: true } : {}),
  });
  const handleChange = (raw: string): void => {
    const next = parse(raw);
    if (next.kind === 'empty') {
      if (committed !== '') write(null);
      setDraft(undefined);
      return;
    }
    if (next.kind === 'value') {
      if (next.value !== committed) write(next.value);
      setDraft(
        raw === next.value
          ? undefined
          : { key: field.bindingKey, sessionWriter: field.setValue, text: raw, committed: false },
      );
      return;
    }
    setDraft({
      key: field.bindingKey,
      sessionWriter: field.setValue,
      text: raw,
      committed: false,
    });
  };
  const commit = (): void => {
    const next = parse(text);
    if (next.kind === 'empty') {
      if (committed !== '') write(null);
      setDraft(undefined);
      return;
    }
    if (next.kind === 'value') {
      if (next.value !== committed) write(next.value);
      setDraft(undefined);
      return;
    }
    setDraft({
      key: field.bindingKey,
      sessionWriter: field.setValue,
      text,
      committed: true,
    });
  };
  return (
    <>
      <TextInput
        {...inputA11y}
        style={styles.input}
        placeholderTextColor={activeTheme.color.muted}
        editable={field.mayWrite}
        keyboardType={node.hints.native.keyboardType}
        textContentType={node.hints.native.textContentType}
        autoCapitalize="none"
        autoCorrect={false}
        {...(node.placeholder === undefined ? {} : { placeholder: node.placeholder })}
        value={text}
        onChangeText={handleChange}
        onBlur={() => {
          commit();
          field.onBlur();
        }}
        returnKeyType="next"
        blurOnSubmit={false}
        onSubmitEditing={() => {
          commit();
          focusNext();
        }}
        ref={setInputRef}
      />
      {formatErrorText === undefined ? null : (
        <Text
          style={styles.danger}
          {...(formatErrorId === undefined ? {} : { nativeID: formatErrorId })}
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
        >
          {formatErrorText}
        </Text>
      )}
    </>
  );
}

/** Parses a finite decimal bound or step, or returns `undefined`. */
function decimalBoundOf(
  raw: number | string | undefined,
): InstanceType<typeof AxiomDecimal> | undefined {
  if (raw === undefined) return undefined;
  try {
    const parsed = new AxiomDecimal(raw);
    return parsed.isFinite() ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Exact next slider value for one stepper press, or `undefined` when outside declared bounds.
 *
 * Uses `AxiomDecimal` + `canonicalDecimal` so fractional slider steps (`0.1`, `0.25`) never suffer
 * binary floating-point drift.
 */
function steppedSliderText(
  value: WireValue | undefined,
  direction: -1 | 1,
  declaration: CompiledField,
  kind: 'integer' | 'decimal',
): string | undefined {
  const min = decimalBoundOf(declaration.minimum);
  const max = decimalBoundOf(declaration.maximum);
  const rawStep = decimalBoundOf(declaration.step);
  if (declaration.step !== undefined) {
    if (rawStep === undefined || !rawStep.gt(0)) return undefined;
    if (kind === 'integer' && !rawStep.isInteger()) return undefined;
  }
  const step = rawStep ?? new AxiomDecimal(1);
  const current =
    typeof value === 'number' || typeof value === 'string' ? decimalBoundOf(value) : undefined;
  const base = current ?? min ?? new AxiomDecimal(0);
  const next = direction === 1 ? base.plus(step) : base.minus(step);
  if (min !== undefined && next.lt(min)) return undefined;
  if (max !== undefined && next.gt(max)) return undefined;
  if (kind === 'integer') {
    if (!next.isInteger()) return undefined;
    const whole = next.toNumber();
    return Number.isSafeInteger(whole) ? String(whole) : undefined;
  }
  try {
    return canonicalDecimal(next);
  } catch {
    return undefined;
  }
}

function BufferedEntry({
  node,
  field,
  a11y,
  guard,
  styles,
  activeTheme,
  rowKey,
  format,
}: {
  readonly node: RenderControlNode;
  readonly field: FieldProps;
  readonly a11y: EntryA11y;
  readonly guard: (action: () => void) => void;
  readonly styles: FieldStyles;
  readonly activeTheme: NativeTheme;
  readonly rowKey?: string | number;
  readonly format: BufferedFormat;
}): ReactElement {
  const buffer = useBufferedInput(node.fieldId, format, rowKey);
  const copy = useHostCopy();
  const { setInputRef, focusNext } = useInputChain(node.fieldId, rowKey);
  const parseErrorText =
    buffer.parseError === undefined
      ? undefined
      : copy.buffer(buffer.parseError, buffer.parseErrorParams);
  const parseErrorId = buffer.parseError === undefined ? undefined : `${field.a11y.errorId}-buffer`;
  const mergedHint = joinTokens(a11y.errorHint, parseErrorText);
  const mergedDescribedBy = joinTokens(a11y.describedBy, parseErrorId);
  const inputA11y = controlA11yProps(a11y.props, {
    ...(mergedHint === undefined ? {} : { errorHint: mergedHint }),
    ...(mergedDescribedBy === undefined ? {} : { describedBy: mergedDescribedBy }),
    ...(a11y.invalid === true || buffer.parseError !== undefined ? { invalid: true } : {}),
  });
  // The Enter key writes the entry now, so a value cannot sit uncommitted behind a keyboard
  // with no Done affordance; the chain then moves focus, and the blur that follows records
  // the visit exactly as a tap-away would.
  const submit = (): void => {
    guard(buffer.commit);
    focusNext();
  };
  // The declaration names the currency, never the host: the adornment below prints that same
  // string beside the entry, and the wire write stays the buffer's own commit.
  const currency = format.kind === 'money' ? node.declaration.currency : undefined;
  const isSlider =
    node.control === 'slider' && (format.kind === 'integer' || format.kind === 'decimal');
  const sliderKind: 'integer' | 'decimal' = format.kind === 'decimal' ? 'decimal' : 'integer';
  const stepperDisabled = !field.mayWrite || buffer.dirty;
  const nextDown = isSlider
    ? steppedSliderText(field.value, -1, node.declaration, sliderKind)
    : undefined;
  const nextUp = isSlider
    ? steppedSliderText(field.value, 1, node.declaration, sliderKind)
    : undefined;
  const input = (
    <TextInput
      {...inputA11y}
      style={styles.input}
      placeholderTextColor={activeTheme.color.muted}
      editable={field.mayWrite}
      keyboardType={node.hints.native.keyboardType}
      {...(node.placeholder === undefined ? {} : { placeholder: node.placeholder })}
      value={buffer.text}
      onChangeText={(text) => guard(() => buffer.setText(text))}
      onBlur={() => {
        // The visit is recorded whether or not the entry was a value: the buffer owns the
        // write, and a refusal it reports must not keep the touched state from showing.
        guard(buffer.commit);
        field.onBlur();
      }}
      returnKeyType="next"
      blurOnSubmit={false}
      onSubmitEditing={submit}
      ref={setInputRef}
    />
  );
  return (
    <>
      {isSlider ? (
        <View style={styles.row}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.integerStep(node.label, 'decrease')}
            accessibilityState={{ disabled: stepperDisabled || nextDown === undefined }}
            aria-disabled={stepperDisabled || nextDown === undefined}
            disabled={stepperDisabled || nextDown === undefined}
            onPress={() => {
              if (!stepperDisabled && nextDown !== undefined) guard(() => buffer.setText(nextDown));
            }}
            style={styles.option}
          >
            <Text style={styles.body}>−</Text>
          </Pressable>
          {input}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.integerStep(node.label, 'increase')}
            accessibilityState={{ disabled: stepperDisabled || nextUp === undefined }}
            aria-disabled={stepperDisabled || nextUp === undefined}
            disabled={stepperDisabled || nextUp === undefined}
            onPress={() => {
              if (!stepperDisabled && nextUp !== undefined) guard(() => buffer.setText(nextUp));
            }}
            style={styles.option}
          >
            <Text style={styles.body}>+</Text>
          </Pressable>
        </View>
      ) : currency === undefined ? (
        input
      ) : (
        <View style={styles.row}>
          {input}
          <Text
            style={styles.currency}
            accessibilityElementsHidden={true}
            importantForAccessibility="no-hide-descendants"
            aria-hidden={true}
          >
            {currency}
          </Text>
        </View>
      )}
      {parseErrorText === undefined ? null : (
        <Text
          style={styles.danger}
          {...(parseErrorId === undefined ? {} : { nativeID: parseErrorId })}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          {parseErrorText}
        </Text>
      )}
    </>
  );
}

/** The visible control failures from the session's reveal policy, verbatim. */
function visibleErrorsOf(field: FieldProps): readonly FieldProps['errors'][number][] {
  return field.visibleErrors;
}

/** The failures a binding announced, in the artifact's order and the selected locale. */
function Errors({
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

/**
 * One failure's own identity inside its binding, for a React key.
 *
 * Derived per rule, gate item or binding fact, so it never names two different errors; a new
 * failure above an old one therefore moves the old text's node rather than reusing it, which is
 * what keeps the announced reason attached to the right control.
 */
function errorKeyOf(error: FieldProps['errors'][number]): string {
  switch (error.kind) {
    case 'validate':
    case 'deferred':
      return `${error.kind}:${error.ruleId}:${error.messageKey}`;
    case 'required':
      return `required:${error.fieldId}@${String(error.rowKey ?? '')}`;
    case 'cardinality':
      return `cardinality:${error.bound}`;
    case 'invalid-value':
      return `invalid-value:${error.code}`;
    case 'access':
      return `access:${error.access}`;
    case 'gate':
      return `gate:${error.gateId}:${error.itemId}:${error.messageKey}`;
    case 'screen':
      return `screen:${error.screenId}:${error.outcome}`;
    case 'row-key':
      return `row-key:${error.code}:${String(error.rowKey)}`;
  }
}

/**
 * One failure's sentence: a rule, a deferred check, a gate and a `required` declaration speak the
 * artifact's own message key, and the remaining kinds paint the host's copy in the selected
 * locale.
 */
function errorTextOf(
  error: FieldProps['errors'][number],
  label: string,
  translate: RenderTranslate,
  copy: HostCopy,
  rowName: string | undefined,
): string | undefined {
  switch (error.kind) {
    case 'validate':
    case 'deferred':
    case 'gate':
      return translate(error.messageKey, error.params);
    case 'required':
      // The artifact's own sentence wins when the requirement declared one; the host's generic
      // sentence exists for a requirement the artifact states no message for.
      return error.messageKey === undefined
        ? copy.required(label, error.rowName ?? rowName)
        : translate(error.messageKey, error.params);
    case 'cardinality':
      return copy.cardinality(label, error.bound, error.count, error.limit);
    case 'invalid-value':
      return copy.invalidValue(label);
    case 'access':
      return copy.notEditable(label, error.access);
    case 'screen':
      return copy.screenUnavailable(error.screenId);
    case 'row-key':
      return copy.rowKey(label, error.rowName);
    default:
      return assertNeverError(error);
  }
}

/** A union arm the compiler proves unreachable. */
function assertNeverError(value: never): never {
  throw new Error(`unreachable field error: ${JSON.stringify(value)}`);
}

function createFieldStyles(activeTheme: NativeTheme) {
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

type FieldStyles = ReturnType<typeof createFieldStyles>;

const FIELD_STYLES = new WeakMap<NativeTheme, FieldStyles>();

function fieldStylesFor(activeTheme: NativeTheme): FieldStyles {
  const cached = FIELD_STYLES.get(activeTheme);
  if (cached !== undefined) return cached;
  const created = createFieldStyles(activeTheme);
  FIELD_STYLES.set(activeTheme, created);
  return created;
}
