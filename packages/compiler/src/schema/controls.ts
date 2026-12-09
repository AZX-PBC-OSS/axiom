import type { Control, FieldItem, Primitive } from '@azx-pbc/axiom-runtime';
import type { AllowUndefinedOptionals } from '../input-types.js';

/**
 * The control matrix, `spec/semantics/model-v1.md`.
 *
 * A control hint is semantic: it names the affordance a renderer should offer and implies
 * nothing about validation, formatting or range. This table is the one authority for which
 * hints a primitive admits — the metaschema closes the vocabulary and the document checks
 * below narrow it per primitive, so a control the matrix does not pair with a primitive is a
 * compile error rather than a hint a renderer silently ignores.
 *
 * `array` states the hints a *scalar or attachment* array admits. A record array renders its
 * own item declaration, so `controlsFor` below answers no hints for it.
 */
export const CONTROLS_BY_PRIMITIVE: Readonly<Record<Primitive, readonly Control[]>> = {
  string: [
    'text',
    'textarea',
    'email',
    'phone',
    'url',
    'password',
    'barcode',
    'select',
    'radio',
    'checkbox',
    'combobox',
  ],
  boolean: ['checkbox', 'switch', 'radio', 'select'],
  integer: ['integer', 'slider', 'select', 'radio', 'combobox', 'rating', 'likert', 'percentage'],
  decimal: ['decimal', 'slider', 'percentage'],
  money: ['money'],
  quantity: ['quantity'],
  duration: ['duration', 'select', 'radio', 'combobox'],
  address: ['address'],
  coordinate: ['map'],
  date: ['date'],
  instant: ['datetime'],
  time: ['time'],
  media_ref: ['media_capture'],
  signature_ref: ['signature_capture'],
  timeslot: ['timeslot'],
  record: [],
  array: ['multiselect', 'rank', 'tags'],
};

/** The hints one field admits, given its primitive and, for an array, its item declaration. */
export function controlsFor(field: {
  readonly primitive: Primitive;
  readonly items?: AllowUndefinedOptionals<FieldItem> | undefined;
}): readonly Control[] {
  if (field.primitive !== 'array') return CONTROLS_BY_PRIMITIVE[field.primitive];
  // A record array's items declare their own controls; the container renders no single one.
  return field.items === undefined ? [] : CONTROLS_BY_PRIMITIVE.array;
}

/** Whether a field of this shape must declare a `control`. */
export function requiresControl(field: {
  readonly primitive: Primitive;
  readonly items?: AllowUndefinedOptionals<FieldItem> | undefined;
}): boolean {
  return field.primitive !== 'record' && controlsFor(field).length > 0;
}

/**
 * The hints that ask the user to choose among declared values: a drop-down, a radio group or a
 * combobox offers one of a domain the field states. With no `options` and no `optionSource` there
 * is nothing to offer, so a renderer with no domain paints the stored value read-only and the
 * user can never choose. A boolean chooser states the same domain as `"true"` and `"false"`.
 */
export const CHOOSER_CONTROLS: ReadonlySet<Control> = new Set(['select', 'radio', 'combobox']);

/**
 * The hints whose scale the renderer reads from the field rather than from a constant:
 * a star rating and a Likert scale draw their point count from `options`, so a field that
 * declares one without a domain gives the renderer nothing to count.
 */
export const OPTION_BOUND_CONTROLS: ReadonlySet<Control> = new Set(['rating', 'likert']);

/**
 * The hints that paint a value between two declared bounds, `MODEL-3.1.4`.
 *
 * A slider without a range has no track to place the thumb on, so both bounds are required. The
 * compiler checks the pair at the field's `control`; the bounds themselves remain the compiled
 * `validate` rules, and the field's copied `minimum`/`maximum` are the renderer's hint.
 */
export const BOUNDED_CONTROLS: ReadonlySet<Control> = new Set(['slider']);
