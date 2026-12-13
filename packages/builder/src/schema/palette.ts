import {
  CHOOSER_CONTROLS,
  CONTROLS_BY_PRIMITIVE,
  OPTION_BOUND_CONTROLS,
  controlsFor,
  optionCodeKindFor,
  requiresControl,
} from '@azx-pbc/axiom-compiler';
import type { OptionCodeKind } from '@azx-pbc/axiom-compiler';
import { ITEM_PRIMITIVES } from '@azx-pbc/axiom-runtime';
import type { Control, DurationUnit, ItemPrimitive, Primitive } from '@azx-pbc/axiom-runtime';
import type { ScalarPrimitive } from './document.js';

/**
 * The field palette: every declaration an author may add, derived from the compiler's control
 * matrix rather than restated.
 *
 * A palette row is what a builder UI offers as a new field. A scalar row is one
 * `(primitive, control)` pair the matrix pairs — `.text` on `string`, `.rating` on `integer` —
 * and a container row is a repeating structure, which is a declaration and not a control: a
 * `record` has no control and the palette does not invent one. A scalar array is a third kind
 * because its `items` declaration is what makes `multiselect`, `rank` and `tags` mean anything.
 *
 * `CONTROLS_BY_PRIMITIVE` is the one authority for the pairing; `FIELD_PALETTE` is a view of it.
 * A control added to the matrix appears here without an edit, and a primitive the matrix gives
 * no controls renders no scalar row.
 *
 * A row is a *declaration shape*, not a whole command: a rating reads its point count from an
 * option domain, a money declaration needs a currency and a scale, an array needs a row identity
 * or a domain, and a container needs members. `needs` states exactly which of those the row
 * cannot supply itself, so a UI can build a complete `addField` (or `addRecordArray`) from the
 * row instead of discovering the missing member from a refusal.
 */

/**
 * The controls that draw their content from a declared option domain.
 *
 * A rating and a Likert scale read their point count from it, and a chooser offers one of its
 * values; a field with one of these controls and no `options`/`optionSource` renders a control
 * with nothing in it. The compiler states both halves (`OPTION_BOUND_CONTROLS` and
 * `CHOOSER_CONTROLS`), so this is a union of its sets rather than a mirror of them.
 */
export const OPTION_DOMAIN_CONTROLS: ReadonlySet<Control> = new Set<Control>([
  ...OPTION_BOUND_CONTROLS,
  ...CHOOSER_CONTROLS,
]);

/** The primitives a field, rather than a container, may declare. */
const SCALAR_PRIMITIVES = [
  'string',
  'boolean',
  'integer',
  'decimal',
  'money',
  'quantity',
  'duration',
  'date',
  'instant',
  'time',
  'media_ref',
  'signature_ref',
  'timeslot',
  'address',
  'coordinate',
] as const satisfies readonly ScalarPrimitive[];

/**
 * The item primitives whose rows a declared option domain identifies.
 *
 * `boolean` is the one scalar primitive whose closed option domain does not carry to an array:
 * `true` and `false` are codes only for a scalar field (`MODEL-3.1.5`), so a boolean array states
 * a row key. The set is derived from the compiler's one answer rather than restating the rule.
 */
export const OPTION_ARRAY_ITEMS: ReadonlySet<ItemPrimitive> = new Set(
  ITEM_PRIMITIVES.filter((item) => optionCodeKindFor('array', item) !== undefined),
);

/**
 * What a palette row cannot state on its own.
 *
 * A row names a shape; the command that authors it must also carry these members, because the
 * closed metaschema requires them for that shape. Every row states all five, so a caller can
 * read the answer without knowing which control or primitive it is looking at.
 */
export interface PaletteNeeds {
  /** An option domain: the control draws its scale or its list from the codes. */
  readonly options: boolean;
  /** A `currency` and a `scale`: the declaration holds money. */
  readonly moneyDomain: boolean;
  /** A row identity: the array's rows are freeform values rather than an option domain. */
  readonly rowKey: boolean;
  /** At least one member: the declaration is a container. */
  readonly members: boolean;
  /**
   * A `covers` list: the declaration is a signature capture, and the fields its signature
   * binds are other declarations a row cannot name.
   */
  readonly covers: boolean;
}

/** The common case: a row that states everything its command needs. */
const NO_NEEDS: PaletteNeeds = {
  options: false,
  moneyDomain: false,
  rowKey: false,
  members: false,
  covers: false,
};

/**
 * The declaration members a row states itself, in the command's own vocabulary.
 *
 * They are the members a shape carries wherever it is authored — a slider's range and its
 * sentences, a duration's unit, a quantity's unit domain — rather than choices the author makes
 * per instance. A row states them so a UI can build the whole `addField` from the row, and the
 * slider's defaults are the ordinary 0–100 track: the author edits the range afterwards with
 * `setFieldDeclaration`.
 */
export interface PaletteDeclaration {
  /** A slider's two bounds, `MODEL-2.1.16`; the compiler refuses a slider without both. */
  readonly minimum?: number | string;
  readonly maximum?: number | string;
  /** The sentence each bound raises; the store mints `field.<trail>.minimum`/`.maximum`. */
  readonly minimumMessage?: string;
  readonly maximumMessage?: string;
  /** A number control's increment, `MODEL-2.1.16`. */
  readonly step?: number | string;
  /** A `quantity` declaration's unit domain, `MODEL-2.1.21`. */
  readonly units?: readonly string[];
  /** A `duration` declaration's unit, `MODEL-2.1.24`. */
  readonly unit?: DurationUnit;
}

/** The members a scalar control row states itself, or `undefined` when it states everything. */
function controlDeclaration(
  primitive: ScalarPrimitive,
  control: Control,
): PaletteDeclaration | undefined {
  if (control === 'slider') {
    return {
      minimum: 0,
      maximum: 100,
      minimumMessage: 'Must be at least 0',
      maximumMessage: 'Must be at most 100',
      step: primitive === 'integer' ? 1 : '0.1',
    };
  }
  if (primitive === 'quantity') return { units: ['each'] };
  if (primitive === 'duration') return { unit: 'minutes' };
  return undefined;
}

/** The members a scalar array row states itself, or `undefined` when it states everything. */
function itemDeclaration(item: ItemPrimitive): PaletteDeclaration | undefined {
  if (item === 'quantity') return { units: ['each'] };
  if (item === 'duration') return { unit: 'minutes' };
  return undefined;
}

/** One palette row: a scalar control, a scalar array, or a container declaration. */
export type FieldPaletteEntry =
  | {
      readonly kind: 'control';
      readonly primitive: ScalarPrimitive;
      readonly control: Control;
      readonly needs: PaletteNeeds;
      /**
       * The `options[].code` kind this declaration admits (`MODEL-3.1.5`), present if and only if
       * `needs.options` is `true`.
       */
      readonly optionCodeKind?: OptionCodeKind;
      readonly declaration?: PaletteDeclaration;
    }
  | {
      readonly kind: 'scalar_array';
      readonly item: ItemPrimitive;
      readonly control: Control;
      readonly needs: PaletteNeeds;
      /**
       * The `options[].code` kind this array's item domain admits (`MODEL-3.1.5`), present if and
       * only if `needs.options` is `true`.
       */
      readonly optionCodeKind?: OptionCodeKind;
      readonly declaration?: PaletteDeclaration;
    }
  | {
      readonly kind: 'container';
      readonly container: 'record' | 'record_array';
      readonly needs: PaletteNeeds;
      /** Containers declare no option domain; always absent. */
      readonly optionCodeKind?: never;
    };

const CONTROL_ENTRIES: readonly FieldPaletteEntry[] = SCALAR_PRIMITIVES.flatMap((primitive) =>
  CONTROLS_BY_PRIMITIVE[primitive].map((control): FieldPaletteEntry => {
    const declaration = controlDeclaration(primitive, control);
    const needsOptions = OPTION_DOMAIN_CONTROLS.has(control);
    const optionCodeKind = needsOptions ? optionCodeKindFor(primitive) : undefined;
    return {
      kind: 'control',
      primitive,
      control,
      needs: {
        ...NO_NEEDS,
        options: needsOptions,
        moneyDomain: primitive === 'money',
        covers: control === 'signature_capture',
      },
      ...(optionCodeKind === undefined ? {} : { optionCodeKind }),
      ...(declaration === undefined ? {} : { declaration }),
    };
  }),
);

const SCALAR_ARRAY_ENTRIES: readonly FieldPaletteEntry[] = ITEM_PRIMITIVES.flatMap((item) =>
  CONTROLS_BY_PRIMITIVE.array.map((control): FieldPaletteEntry => {
    const declaration = itemDeclaration(item);
    const optionCodeKind = optionCodeKindFor('array', item);
    const needsOptions = optionCodeKind !== undefined;
    return {
      kind: 'scalar_array',
      item,
      control,
      needs: {
        ...NO_NEEDS,
        // A string, integer or duration row requires a declared option domain and is identified
        // by its values; every other row supplies an assigned row key as its starting identity.
        options: needsOptions,
        moneyDomain: item === 'money',
        rowKey: !needsOptions,
      },
      ...(optionCodeKind === undefined ? {} : { optionCodeKind }),
      ...(declaration === undefined ? {} : { declaration }),
    };
  }),
);

/** Every value a builder UI may offer, in one closed list. */
export const FIELD_PALETTE: readonly FieldPaletteEntry[] = [
  ...CONTROL_ENTRIES,
  ...SCALAR_ARRAY_ENTRIES,
  { kind: 'container', container: 'record', needs: { ...NO_NEEDS, members: true } },
  { kind: 'container', container: 'record_array', needs: { ...NO_NEEDS, members: true } },
];

/** Whether a field of this shape must state a control at all. */
export function fieldRequiresControl(
  primitive: Primitive,
  items: ItemPrimitive | undefined,
): boolean {
  return requiresControl(
    items === undefined ? { primitive } : { primitive, items: { primitive: items } },
  );
}

/** Every control hint a field of this shape admits. */
export function fieldsControls(
  primitive: Primitive,
  items: ItemPrimitive | undefined,
): readonly Control[] {
  return controlsFor(
    items === undefined ? { primitive } : { primitive, items: { primitive: items } },
  );
}
