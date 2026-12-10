import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  ExportedRowIdentity,
  NaturalRowIdentity,
} from '@azx-pbc/axiom-runtime';

/**
 * The one record the row-identity suites project.
 *
 * The form-state, withheld-unit and export-identity modules all answer about the same natural-key
 * array, and about the identity spelling it produces, so each is stated once here rather than
 * copied into each module: a change to what a row identity is has one place to land.
 */

/** A record array whose natural key is its own `f_key` member. */
export const NATURAL_FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_cell', primitive: 'string', control: 'text' },
    ],
  },
];

/**
 * The fixture artifact over `fields`.
 *
 * `schemaId` names the suite rather than a document, so a diagnostic a case asserts on cannot be
 * mistaken for one a compiled host artifact produced.
 */
export function schema(
  fields: readonly CompiledField[],
  rules: readonly CompiledRule[] = [],
): CompiledSchema {
  return { schemaId: 'row_identity', schemaVersion: 1, exprVersion: 1, fields, rules };
}

/** The overlay that answers one field masked, everything else readable. */
export function mask(fieldId: string): NonNullable<EvaluationInput['overlay']> {
  return {
    accessVersion: 1,
    defaultAccess: 'read_write',
    rules: [{ kind: 'exact', match: fieldId, access: 'masked' }],
  };
}

/** One exported natural-key row's identity, addressed by the key the export carries. */
export function keyedRow(rowKey: string | number): NaturalRowIdentity {
  return { kind: 'key', rowKey };
}

/** The export-aligned identity of one natural-key array's exported rows, in exported order. */
export function naturalRows(...rows: readonly NaturalRowIdentity[]): ExportedRowIdentity {
  return { mode: 'natural', rows };
}
