import { assertNever, isRecord } from '@azx-pbc/axiom-runtime';
import type { ArtifactShape, FieldIdsOf, TypedArtifact, WireValue } from '@azx-pbc/axiom-runtime';
import type { FieldProps } from '../field-props.js';
import { useField, useFormSessionFor } from '../useField.js';
import type { FieldBindingArgs } from '../typed.js';

/**
 * One binding's value, tagged by the declaration that gives it its domain.
 *
 * `FieldProps.value` is the wire union — a money amount is `{ minor, currency, scale }`, a
 * timeslot and an attachment are records, an authored empty value is `null` — so a control that
 * wanted a string wrote a `typeof` chain, and the two most-copied snippets rendered `''` for a
 * money amount and the word `null` for an authored empty. This is the narrowed answer: a control
 * branches once on `kind`, and the domain's own members are in the arm that carries them.
 *
 * `text` is not a member here: `FieldProps.text` already states the display text for every
 * domain, and a control that only shows a value reads that instead.
 */
export type FieldValue =
  /** No value this binding holds: absent, or the authored `null` that `empty()` calls empty. */
  | { readonly kind: 'absent' }
  /** A value the resolved access withholds; only `maskedText` may be shown in its place. */
  | { readonly kind: 'unreadable' }
  /** `string`, `decimal`, `date`, `instant` and an enumerated code, in their canonical text. */
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'integer'; readonly value: number }
  | { readonly kind: 'boolean'; readonly value: boolean }
  /** An amount in minor units, with the domain its declaration states. */
  | {
      readonly kind: 'money';
      readonly minor: string;
      readonly currency: string;
      readonly scale: number;
    }
  /** A measured amount and the unit its declaration binds it to. */
  | { readonly kind: 'quantity'; readonly value: string; readonly unit: string }
  /** A civil date and the window it names. */
  | {
      readonly kind: 'timeslot';
      readonly localDate: string;
      readonly start?: string;
      readonly end?: string;
    }
  /** A `media_ref` or `signature_ref`, by the identity the wire holds. */
  | { readonly kind: 'reference'; readonly id: string }
  /** A scalar or attachment array's items, in order. */
  | { readonly kind: 'list'; readonly items: readonly WireValue[] }
  /** One nested record. */
  | { readonly kind: 'record'; readonly record: Readonly<Record<string, WireValue>> }
  /**
   * A value the declaration's domain did not describe — never expected from a compiled artifact,
   * and stated rather than dropped so a control can still render `FieldProps.text`.
   */
  | { readonly kind: 'opaque'; readonly value: WireValue };

/** The four facts one binding's value is read from. */
type ValueSource = Pick<
  FieldProps,
  'value' | 'descriptor' | 'computation' | 'access' | 'maskedText'
>;

/** Whether the access answer withholds the value this device holds. */
function isWithheld(source: ValueSource): boolean {
  return (
    source.maskedText !== undefined ||
    source.access === 'masked' ||
    source.access === 'hidden' ||
    source.access === 'write_only'
  );
}

/** A money value's members, when the value carries all three. */
function moneyOf(
  value: Readonly<Record<string, WireValue>>,
): Extract<FieldValue, { readonly kind: 'money' }> | undefined {
  const minor = value['minor'];
  const currency = value['currency'];
  const scale = value['scale'];
  if (typeof minor !== 'string' || typeof currency !== 'string' || typeof scale !== 'number') {
    return undefined;
  }
  return { kind: 'money', minor, currency, scale };
}

/** A quantity's amount and unit, when the value carries both. */
function quantityOf(
  value: Readonly<Record<string, WireValue>>,
): Extract<FieldValue, { readonly kind: 'quantity' }> | undefined {
  const amount = value['value'];
  const unit = value['unit'];
  if (typeof amount !== 'string' || typeof unit !== 'string') return undefined;
  return { kind: 'quantity', value: amount, unit };
}

/** A timeslot's date and window, when the value carries a date. */
function timeslotOf(
  value: Readonly<Record<string, WireValue>>,
): Extract<FieldValue, { readonly kind: 'timeslot' }> | undefined {
  const localDate = value['localDate'];
  if (typeof localDate !== 'string') return undefined;
  const start = value['start'];
  const end = value['end'];
  return {
    kind: 'timeslot',
    localDate,
    ...(typeof start === 'string' ? { start } : {}),
    ...(typeof end === 'string' ? { end } : {}),
  };
}

/**
 * Reads one binding's value as the declaration's domain.
 *
 * A writer's value wins over the record's, exactly as `renderFieldText` reads them: a computed
 * total is the value the control must show, and the record holds whatever the user last typed.
 * Not exported: the only caller is `useFieldValue`, and a host holding a `FieldProps` reads
 * `field.text` or calls the hook again.
 */
function fieldValueOf(source: ValueSource): FieldValue {
  const resolved = source.computation.kind === 'value' ? source.computation.value : source.value;
  if (resolved === undefined)
    return isWithheld(source) ? { kind: 'unreadable' } : { kind: 'absent' };
  if (resolved === null) return { kind: 'absent' };
  switch (source.descriptor.primitive) {
    case 'string':
    case 'decimal':
    case 'date':
    case 'instant':
    case 'time':
      return typeof resolved === 'string'
        ? { kind: 'text', text: resolved }
        : { kind: 'opaque', value: resolved };
    case 'integer':
      return typeof resolved === 'number'
        ? { kind: 'integer', value: resolved }
        : { kind: 'opaque', value: resolved };
    case 'boolean':
      return typeof resolved === 'boolean'
        ? { kind: 'boolean', value: resolved }
        : { kind: 'opaque', value: resolved };
    case 'quantity': {
      if (!isRecord(resolved)) return { kind: 'opaque', value: resolved };
      return quantityOf(resolved) ?? { kind: 'opaque', value: resolved };
    }
    case 'duration':
    case 'address':
    case 'coordinate':
      return { kind: 'opaque', value: resolved };
    case 'money': {
      if (!isRecord(resolved)) return { kind: 'opaque', value: resolved };
      return moneyOf(resolved) ?? { kind: 'opaque', value: resolved };
    }
    case 'timeslot': {
      if (!isRecord(resolved)) return { kind: 'opaque', value: resolved };
      return timeslotOf(resolved) ?? { kind: 'opaque', value: resolved };
    }
    case 'media_ref':
    case 'signature_ref': {
      const raw: unknown = resolved;
      if (!isRecord(raw)) return { kind: 'opaque', value: resolved };
      const id = raw['id'];
      return typeof id === 'string'
        ? { kind: 'reference', id }
        : { kind: 'opaque', value: resolved };
    }
    case 'array':
      return Array.isArray(resolved)
        ? { kind: 'list', items: resolved }
        : { kind: 'opaque', value: resolved };
    case 'record':
      return isRecord(resolved)
        ? { kind: 'record', record: resolved }
        : { kind: 'opaque', value: resolved };
    default:
      // A primitive added to the model must be given an arm, not fall through to `undefined`.
      return assertNever(source.descriptor.primitive);
  }
}

/**
 * The value of one binding, tagged by its declaration, `useFieldValue()`.
 *
 * Reads the same binding `useField` does, so it re-renders with it and no second subscription
 * exists. A control that edits a value uses it for the domain (`money`, `timeslot`, `record`) and
 * `useBufferedInput` for the text a keystroke passes through.
 *
 * Two doors share this hook. The typed door takes the artifact `defineDocument` returns and
 * accepts only a declared field id, with a row key exactly where the declaration holds rows.
 * The untyped door — `useFieldValue(fieldId, rowKey)` — is unchanged, for a host that holds a
 * runtime artifact and names no types. Both read the same binding, and the runtime judges both.
 */
export function useFieldValue<Shape extends ArtifactShape, Id extends FieldIdsOf<Shape>>(
  definition: TypedArtifact<Shape>,
  fieldId: Id,
  ...rowKey: FieldBindingArgs<Shape, Id>
): FieldValue;
export function useFieldValue(fieldId: string, rowKey?: string | number): FieldValue;
export function useFieldValue(
  definitionOrFieldId: TypedArtifact<ArtifactShape> | string,
  fieldIdOrRowKey?: string | number,
  rowKey?: string | number,
): FieldValue {
  const typed = typeof definitionOrFieldId !== 'string';
  const fieldId = typed ? fieldIdOrRowKey : definitionOrFieldId;
  const bindingRowKey = typed ? rowKey : fieldIdOrRowKey;
  if (typeof fieldId !== 'string') {
    throw new Error('@azx-pbc/axiom-react: useFieldValue must name a field id');
  }
  useFormSessionFor(typed ? definitionOrFieldId : undefined, 'useFieldValue');
  return fieldValueOf(useField(fieldId, bindingRowKey));
}
