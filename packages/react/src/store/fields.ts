import { AxiomError, toHostWireValue, wireDeclarationOf } from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';

/**
 * Where one declared field's value lives, and whether it is one value per row.
 *
 * This is the React binding's own map of the artifact, not a second derivation: `path` and
 * `arrayContainerId` are declaration facts the artifact states, and everything a control
 * renders comes from the engine's derived state.
 */
export interface FieldFacts {
  readonly field: CompiledField;
  /** Where the value lives in `values`: through every record container, ending at this id. */
  readonly path: readonly string[];
  /** The array container this field is an item field of, when it is one. */
  readonly arrayContainerId: string | undefined;
}

const FACTS = new WeakMap<readonly CompiledField[], ReadonlyMap<string, FieldFacts>>();

/** Indexes every declared field and its members once per artifact. */
export function fieldFacts(compiled: CompiledSchema): ReadonlyMap<string, FieldFacts> {
  const cached = FACTS.get(compiled.fields);
  if (cached !== undefined) return cached;
  const facts = new Map<string, FieldFacts>();
  indexFields(compiled.fields, [], undefined, facts);
  FACTS.set(compiled.fields, facts);
  return facts;
}

/**
 * The facts of one binding, refusing a reference the artifact cannot bind.
 *
 * An item field declares one value per row, so a binding to it without a row key would report
 * the field's own absent value forever; a field that holds no rows cannot be given one. Both
 * are refused by name rather than answered with a plausible default.
 */
export function fieldFactsOf(
  facts: ReadonlyMap<string, FieldFacts>,
  fieldId: string,
  rowKey: string | number | undefined,
  schemaId: string,
): FieldFacts {
  const found = facts.get(fieldId);
  if (found === undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `${JSON.stringify(fieldId)} is not a field of schema ${schemaId}`,
      fieldId,
    );
  }
  if (found.arrayContainerId !== undefined && rowKey === undefined) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `${JSON.stringify(fieldId)} is declared inside array ${JSON.stringify(found.arrayContainerId)}; a row value needs a row binding (a row key)`,
      fieldId,
    );
  }
  if (
    rowKey !== undefined &&
    found.arrayContainerId === undefined &&
    found.field.primitive !== 'array'
  ) {
    throw new AxiomError(
      'ENGINE_ERROR',
      `${JSON.stringify(fieldId)} holds no rows, so a row key cannot name one`,
      fieldId,
    );
  }
  return found;
}

/**
 * Validates every initial value against its declaration.
 *
 * Only a top-level field has its own key in `values`. An undeclared key, an explicit `undefined`,
 * or a declared field in the wrong place is refused rather than silently dropped and later exported
 * as if it had been entered. Every value entering the store is read through the wire contract once,
 * so a host supplying a draft cannot seed a session the boundary would have refused.
 */
export function validateInitialValues(
  facts: ReadonlyMap<string, FieldFacts>,
  values: Readonly<Record<string, WireValue>>,
): Readonly<Record<string, WireValue>> {
  const checked: Record<string, WireValue> = {};
  for (const fieldId of Object.keys(values)) {
    const found = facts.get(fieldId);
    if (found === undefined) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `the record holds undeclared field ${fieldId}`,
        `$.values.${fieldId}`,
      );
    }
    if (found.arrayContainerId !== undefined) {
      throw new AxiomError(
        'ENGINE_ERROR',
        `this field is declared inside array ${JSON.stringify(found.arrayContainerId)} and has no field-level value`,
        fieldId,
      );
    }
    if (found.path.length !== 1) {
      throw new AxiomError(
        'ENGINE_ERROR',
        'this field is a record member and is supplied inside its container',
        fieldId,
      );
    }
    const raw = values[fieldId];
    // An opening record is the host's, not a respondent's: a value of the wrong domain is the
    // host's bug, so it answers `LATE_BOUND_TYPE_MISMATCH` with both domains rather than the
    // blanket engine error, and the application can log it as its own defect.
    checked[fieldId] = toHostWireValue(raw, `$.values.${fieldId}`, wireDeclarationOf(found.field));
  }
  return checked;
}

/** Indexes one field and every member it holds. */
function indexFields(
  fields: readonly CompiledField[],
  path: readonly string[],
  arrayContainerId: string | undefined,
  facts: Map<string, FieldFacts>,
): void {
  for (const field of fields) {
    const fieldPath = [...path, field.fieldId];
    const itemField = field.primitive === 'array';
    facts.set(field.fieldId, {
      field,
      // An item member of an array has one value per row, so its field-level path is the
      // array that holds it rather than a home of its own.
      path: arrayContainerId === undefined ? fieldPath : path,
      arrayContainerId,
    });
    if (field.fields !== undefined) {
      indexFields(
        field.fields,
        itemField ? path : fieldPath,
        itemField ? field.fieldId : arrayContainerId,
        facts,
      );
    }
  }
}
