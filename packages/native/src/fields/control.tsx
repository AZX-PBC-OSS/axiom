/**
 * The control dispatcher: the declared hint and primitive mapped to an affordance, the binding read
 * once, and the entry that paints it.
 *
 * A control whose value the device cannot write from the domain it holds is printed as text rather
 * than given a text box that would write a wire shape the contract refuses, so the plan and the
 * one static-value check decide every family in one place.
 */

import { errorKey, translateMessage, useField } from '@azx-pbc/axiom-react';
import type {
  BufferedFormat,
  FieldProps,
  RenderControlNode,
  RenderTranslate,
} from '@azx-pbc/axiom-react';
import type { ReactElement } from 'react';
import { Switch, Text, TextInput, View } from 'react-native';
import { useHostCopy } from '../copy.js';
import type { HostCopy } from '../copy.js';
import { useControlComponents } from '../controls.js';
import { paintsStaticValue } from '../field-editability.js';
import { useInputChain } from '../input-chain.js';
import { controlA11yProps, toNativeProps } from '../render/native.js';
import { useNativeTheme } from '../theme.js';
import type { NativeTheme } from '../theme.js';
import { BarcodeEntry, MediaEntry, PositionEntry, SignatureEntry } from './capture.js';
import { BooleanChoiceEntry, ChoiceEntry } from './choice.js';
import {
  AddressEntry,
  BufferedEntry,
  DurationEntry,
  QuantityEntry,
  TemporalEntry,
} from './composite-buffered.js';
import { ListEntry, RankEntry } from './list-rank.js';
import type { EntryA11y, FieldStyles, ResolvedErrorItem } from './shared.js';
import {
  Errors,
  fieldStylesFor,
  joinTokens,
  ReadOnlyValue,
  useFocusableRef,
  useWriteGuard,
} from './shared.js';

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

/**
 * One control, bound to its session binding. Returns `null` when `!field.visible` (including
 * hidden bindings and absent rows).
 */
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
}): ReactElement | null {
  const field = useField(node.fieldId, rowKey);
  if (!field.visible) return null;
  return (
    <ControlBody
      node={node}
      field={field}
      {...(rowKey === undefined ? {} : { rowKey })}
      {...(rowName === undefined ? {} : { rowName })}
      translate={translate}
    />
  );
}

function ControlBody({
  node,
  field,
  rowKey,
  rowName,
  translate,
}: {
  readonly node: RenderControlNode;
  readonly field: ReturnType<typeof useField>;
  readonly rowKey?: string | number | undefined;
  readonly rowName?: string | undefined;
  readonly translate: RenderTranslate;
}): ReactElement {
  const activeTheme = useNativeTheme();
  const styles = fieldStylesFor(activeTheme);
  const components = useControlComponents();
  const plan = planOf(node);
  const copy = useHostCopy();
  const label = translate(field.descriptor.labelKey ?? field.fieldId);
  const visibleErrors = visibleErrorsOf(field);
  const errorItems: readonly ResolvedErrorItem[] = visibleErrors.flatMap((error) => {
    const text = errorTextOf(error, label, translate, copy, rowName);
    return text === undefined ? [] : [{ key: errorKey(error), text }];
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
          key={field.renderKey}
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
  const setSwitchRef = useFocusableRef(setInputRef);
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
              : { submitBehavior: 'submit', onSubmitEditing: () => focusNext() })}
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
            submitBehavior="submit"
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
            guard={guard}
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
        // A rename keeps this entry mounted; the session's `renderKey` retires it, not the address.
        return (
          <SignatureEntry
            key={field.renderKey}
            field={field}
            a11y={a11y}
            styles={styles}
            {...(rowKey === undefined ? {} : { rowKey })}
            translate={translate}
          />
        );
      case 'media':
        // A rename keeps this entry mounted; the session's `renderKey` retires it, not the address.
        return (
          <MediaEntry
            key={field.renderKey}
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
        // A rename keeps this entry mounted; the session's `renderKey` retires it, not the address.
        return (
          <BarcodeEntry
            key={field.renderKey}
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
        // A rename keeps this entry mounted; the session's `renderKey` retires it, not the address.
        return (
          <PositionEntry
            key={field.renderKey}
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
          accessibilityLiveRegion="polite"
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

/** The visible control failures from the session's reveal policy, verbatim. */
function visibleErrorsOf(field: FieldProps): readonly FieldProps['errors'][number][] {
  return field.visibleErrors;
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
      return translateMessage(
        translate,
        error.messageKey,
        error.params,
        error.paramsWithheld,
        copy.withheldMessage,
      );
    case 'required':
      // The artifact's own sentence wins when the requirement declared one; the host's generic
      // sentence exists for a requirement the artifact states no message for.
      return error.messageKey === undefined
        ? copy.required(label, error.rowName ?? rowName)
        : translateMessage(
            translate,
            error.messageKey,
            error.params,
            error.paramsWithheld,
            copy.withheldMessage,
          );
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
