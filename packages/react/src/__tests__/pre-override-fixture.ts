import type {
  AccessEntry,
  ArtifactShape,
  PreOverrideDefaultEvidence,
  RuleExplanation,
  TypedArtifact,
  WireValue,
} from '@azx-pbc/axiom-runtime';

/**
 * The artifact the pre-override explanation tests evaluate.
 *
 * A field-scoped default and an item-scoped default each sit behind an active companion override,
 * so a committed pass keeps the stored value and never evaluates either expression
 * (`RULES-2.1.8`). The opt-in `explainField` option is the only door that reveals what each
 * default would have written. One row of the array is overridden and its sibling is not, so a test
 * can also prove row selection rather than a declaration-wide answer.
 */
export const PRE_OVERRIDE_SCHEMA: TypedArtifact<ArtifactShape> = {
  schemaId: 'react_pre_override_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_base', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_override', primitive: 'boolean', control: 'checkbox' },
    {
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_line_key' },
      fields: [
        { fieldId: 'f_line_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_line_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_line_value', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_line_override', primitive: 'boolean', control: 'checkbox' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_total',
      kind: 'defaultCompute',
      scope: 'field',
      fieldId: 'f_total',
      overrideFieldId: 'f_override',
      evaluateOn: 'client',
      expr: {
        kind: 'call',
        op: '*',
        args: [
          { kind: 'path', path: 'f_base' },
          { kind: 'literal', domain: 'integer', value: 2 },
        ],
      },
    },
    {
      // `$it.f_line_qty * 10 + $i`, so one expression names the row value and its index.
      ruleId: 'r_line',
      kind: 'defaultCompute',
      scope: 'item',
      fieldId: 'f_lines',
      targetFieldId: 'f_line_value',
      overrideFieldId: 'f_line_override',
      evaluateOn: 'client',
      expr: {
        kind: 'call',
        op: '+',
        args: [
          {
            kind: 'call',
            op: '*',
            args: [
              { kind: 'path', path: '$it.f_line_qty' },
              { kind: 'literal', domain: 'integer', value: 10 },
            ],
          },
          { kind: 'path', path: '$i' },
        ],
      },
    },
  ],
};

/** The starting record: both overrides active, so the stored values are the ones kept. */
export const PRE_OVERRIDE_VALUES: Readonly<Record<string, WireValue>> = {
  f_base: 10,
  f_total: 77,
  f_override: true,
  f_lines: [
    { f_line_key: 'a', f_line_qty: 2, f_line_value: 999, f_line_override: true },
    { f_line_key: 'b', f_line_qty: 3, f_line_value: 5 },
  ],
};

/** A host projection over the fixture: every binding is editable. */
export const PRE_OVERRIDE_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_base', access: 'read_write' },
  { fieldId: 'f_total', access: 'read_write' },
  { fieldId: 'f_override', access: 'read_write' },
  { fieldId: 'f_lines', access: 'read_write' },
  { fieldId: 'f_line_key', access: 'read_write' },
  { fieldId: 'f_line_qty', access: 'read_write' },
  { fieldId: 'f_line_value', access: 'read_write' },
  { fieldId: 'f_line_override', access: 'read_write' },
];

/** The explained rule entry, failing fast when the explanation omits it. */
export function ruleEntryOf(
  explanation: { readonly rules: readonly RuleExplanation[] },
  ruleId: string,
  rowKey?: string | number,
): RuleExplanation {
  const rule = explanation.rules.find(
    (entry) => entry.ruleId === ruleId && (rowKey === undefined || entry.rowKey === rowKey),
  );
  if (rule === undefined) {
    throw new Error(
      `expected rule ${ruleId}${rowKey === undefined ? '' : ` (${String(rowKey)})`} in explanation`,
    );
  }
  return rule;
}

/** The evidence one explained rule states, or `undefined` when the rule was not overridden. */
export function evidenceOf(
  explanation: { readonly rules: readonly RuleExplanation[] },
  ruleId: string,
  rowKey?: string | number,
): PreOverrideDefaultEvidence | undefined {
  return ruleEntryOf(explanation, ruleId, rowKey).preOverrideDefault;
}
