import type { AccessEntry, CompiledSchema, WireValue, WireRecord } from '@azx-pbc/axiom-runtime';

/**
 * The artifact the hook tests evaluate: a validated name, a required note, a computed total, a
 * stored secret, a masked value a rule may read, a hidden value the submission excludes, a
 * captured signature that covers one submitted value, and twenty addressable rows.
 */
export const HOOKS_SCHEMA: CompiledSchema = {
  schemaId: 'react_hooks_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  onHide: 'exclude',
  fields: [
    { fieldId: 'f_name', primitive: 'string', control: 'text' },
    { fieldId: 'f_note', primitive: 'string', control: 'textarea' },
    { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    { fieldId: 'f_masked', primitive: 'string', control: 'text' },
    { fieldId: 'f_masked_read', primitive: 'string', control: 'text' },
    { fieldId: 'f_hidden', primitive: 'string', control: 'text' },
    { fieldId: 'f_signature', primitive: 'signature_ref' },
    { fieldId: 'f_signed', primitive: 'string', control: 'text' },
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_row_value', primitive: 'string', control: 'text' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_note_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_note',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
    {
      ruleId: 'r_total',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_total',
      evaluateOn: 'client',
      expr: {
        kind: 'call',
        op: 'sum',
        args: [
          {
            kind: 'list',
            items: [
              { kind: 'path', path: 'f_amount' },
              { kind: 'literal', domain: 'decimal', value: '1' },
            ],
          },
        ],
      },
    },
    {
      // A display-only failure: it changes a field's messages without touching its value, so a
      // watcher of that field must not re-render for it.
      ruleId: 'r_name_warn',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_name',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'validate.name_warn',
      expr: {
        kind: 'compare',
        op: '>=',
        args: [
          { kind: 'path', path: 'f_amount' },
          { kind: 'literal', domain: 'decimal', value: '1' },
        ],
      },
    },
    {
      ruleId: 'r_row_value',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_row_value',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.row_value',
      expr: {
        kind: 'compare',
        op: '!=',
        args: [
          { kind: 'path', path: '$it.f_row_value' },
          { kind: 'literal', domain: 'string', value: 'bad' },
        ],
      },
    },
  ],
};

/** The row the item rule rejects when its value is edited. */
export const BAD_ROW = 'r2';

const ROW_COUNT = 20;

/** The addressable rows, keyed `r0`… and each carrying the value the item rule accepts. */
export function initialRows(): readonly WireRecord[] {
  return Array.from({ length: ROW_COUNT }, (_, index) => ({
    f_row_key: `r${String(index)}`,
    f_row_value: `value-${String(index)}`,
  }));
}

/** A signature covering a value the projection delivers, so a valid submission carries it. */
const COVERING_SIGNATURE: WireRecord = {
  id: 'sig_1',
  mediaRefId: 'media_1',
  signerRole: 'RESPONDENT',
  signedAt: '2026-01-01T00:00:00.000Z',
  schemaVersion: 1,
  dataHash: 'a'.repeat(64),
  status: 'CAPTURED',
  coveredTargets: [{ fieldId: 'f_signed' }],
};

/**
 * A signature whose covered target the projection withholds: a signature must not travel
 * without the value it binds, so the submission is refused rather than silently losing it.
 */
export const WITHHELD_SIGNATURE: WireRecord = {
  ...COVERING_SIGNATURE,
  id: 'sig_2',
  coveredTargets: [{ fieldId: 'f_hidden' }],
};

/** The fixture's starting record. */
export const HOOKS_VALUES: Readonly<Record<string, WireValue>> = {
  // The captured signature travels with the value it binds.

  f_name: 'Ada',
  f_amount: '2',
  f_secret: 'SENTINEL-WRITE-ONLY',
  f_masked: 'SENTINEL-MASKED',
  f_masked_read: 'ABCDE',
  f_hidden: 'EXCLUDED-SENTINEL',
  f_signed: 'signed-value',
  f_signature: { ...COVERING_SIGNATURE },
  f_rows: [...initialRows()],
};

/**
 * A flat access projection: the values the server withheld, a value this device may not read
 * and never writes, and one a rule may read through `allowMaskedRead` in the overlay fixture.
 */
export const HOOKS_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_name', access: 'read_write' },
  { fieldId: 'f_note', access: 'read_write' },
  { fieldId: 'f_amount', access: 'read_write' },
  { fieldId: 'f_secret', access: 'write_only' },
  { fieldId: 'f_masked', access: 'masked' },
  { fieldId: 'f_masked_read', access: 'masked' },
  { fieldId: 'f_hidden', access: 'hidden' },
  { fieldId: 'f_signature', access: 'read_only' },
  { fieldId: 'f_signed', access: 'read_only' },
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_key', access: 'read_only' },
  { fieldId: 'f_row_value', access: 'read_write' },
];
