import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';

/**
 * The artifact the binding tests evaluate: three numeric fields, a computed total, one
 * rule of each kind that changes a field's renderable state, values the projection
 * withholds, a record with a masked member and an array whose item fields need row
 * identity the walking skeleton does not carry.
 */
export const SCHEMA: CompiledSchema = {
  schemaId: 'react_binding_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  context: { roots: [{ path: 'visit_sequence', primitive: 'integer', nullability: 'required' }] },
  fields: [
    { fieldId: 'f_a', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_b', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
    { fieldId: 'f_required', primitive: 'string', control: 'text' },
    { fieldId: 'f_secret', primitive: 'string', control: 'text' },
    { fieldId: 'f_hidden', primitive: 'string', control: 'text' },
    { fieldId: 'f_history', primitive: 'boolean', control: 'checkbox' },
    {
      fieldId: 'f_record',
      primitive: 'record',
      fields: [
        { fieldId: 'f_member', primitive: 'string', control: 'text' },
        { fieldId: 'f_extra', primitive: 'string', control: 'text' },
      ],
    },
    {
      fieldId: 'f_guarded',
      primitive: 'record',
      fields: [
        { fieldId: 'f_guarded_open', primitive: 'string', control: 'text' },
        { fieldId: 'f_guarded_locked', primitive: 'string', control: 'text' },
      ],
    },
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
      ruleId: 'r_a_minimum',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_a',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.a_minimum',
      params: { minimum: { kind: 'literal', domain: 'decimal', value: '1' } },
      expr: {
        kind: 'compare',
        op: '>=',
        args: [
          { kind: 'path', path: 'f_a' },
          { kind: 'literal', domain: 'decimal', value: '1' },
        ],
      },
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
              { kind: 'path', path: 'f_a' },
              { kind: 'path', path: 'f_b' },
            ],
          },
        ],
      },
    },
    {
      ruleId: 'r_flag_visible',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_flag',
      evaluateOn: 'client',
      expr: {
        kind: 'compare',
        op: '>=',
        args: [
          { kind: 'path', path: 'f_a' },
          { kind: 'literal', domain: 'decimal', value: '5' },
        ],
      },
    },
    {
      ruleId: 'r_flag_enabled',
      kind: 'enabled',
      scope: 'field',
      fieldId: 'f_flag',
      evaluateOn: 'client',
      expr: {
        kind: 'compare',
        op: '<',
        args: [
          { kind: 'path', path: 'f_b' },
          { kind: 'literal', domain: 'decimal', value: '10' },
        ],
      },
    },
    {
      ruleId: 'r_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_required',
      evaluateOn: 'client',
      expr: {
        kind: 'compare',
        op: '!=',
        args: [
          { kind: 'path', path: 'f_required' },
          { kind: 'literal', domain: 'null', value: null },
        ],
      },
    },
    {
      ruleId: 'r_hidden_compute',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_hidden',
      evaluateOn: 'client',
      expr: { kind: 'path', path: 'f_a' },
    },
    {
      ruleId: 'r_history_server',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_history',
      severity: 'block',
      evaluateOn: 'server',
      messageKey: 'validate.history',
      expr: {
        kind: 'compare',
        op: '>=',
        args: [
          { kind: 'path', path: 'context.visit_sequence' },
          { kind: 'literal', domain: 'integer', value: 2 },
        ],
      },
    },
  ],
};

/**
 * A host projection over the fixture. `f_total` and the record members are unmentioned,
 * so they resolve to the fail-closed `read_only` default.
 */
export const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_a', access: 'read_write' },
  { fieldId: 'f_b', access: 'read_write' },
  { fieldId: 'f_flag', access: 'read_write' },
  { fieldId: 'f_required', access: 'read_write' },
  { fieldId: 'f_secret', access: 'write_only' },
  { fieldId: 'f_hidden', access: 'hidden' },
  { fieldId: 'f_record', access: 'read_write' },
  { fieldId: 'f_guarded', access: 'read_write' },
  { fieldId: 'f_guarded_locked', access: 'masked' },
  { fieldId: 'f_rows', access: 'read_write' },
];

/**
 * The starting record: an editable pair, a stored secret, a hidden value, two records and
 * one array row.
 */
export const INITIAL_VALUES: Readonly<Record<string, WireValue>> = {
  f_a: '2',
  f_b: '3',
  f_secret: 'stored-secret',
  f_hidden: 'hidden-value',
  f_record: { f_member: 'member-one', f_extra: 'extra-one' },
  f_guarded: { f_guarded_open: 'guarded-open', f_guarded_locked: 'guarded-locked' },
  f_rows: [{ f_row_key: 'row_1', f_row_value: 'row-value' }],
};
