import { describe, expect, it } from 'vitest';
import { describeFormState } from '@azx-pbc/axiom-runtime';
import type {
  AccessEntry,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
} from '@azx-pbc/axiom-runtime';

/**
 * A missing required value is a blocker with identity, `[ENGINE-7.1.5]`.
 *
 * A per-row requirement used to leave the report's rule `PASS` (its condition fired), the
 * field `missing`, `blockers` empty and the verdict `BLOCKED` — a refusal the form could not
 * attribute. The blocker now names the field and row, so a summary has one list to read.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

const FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_key' },
    fields: [
      { fieldId: 'f_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    ],
  },
];

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_key', access: 'read_write' },
  { fieldId: 'f_amount', access: 'read_write' },
];

/** The same array with an id the host mints rather than a key the reader chose. */
const ASSIGNED_FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'assigned' },
    fields: [{ fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' }],
  },
];

const ASSIGNED_ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_amount', access: 'read_write' },
];

function requiredAmount(messageKey?: string): CompiledRule {
  return {
    ruleId: 'r_amount_required',
    kind: 'required',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_amount',
    evaluateOn: 'client',
    expr: TRUE,
    ...(messageKey === undefined ? {} : { messageKey }),
  };
}

function schema(
  rules: readonly CompiledRule[],
  fields: readonly CompiledField[] = FIELDS,
): CompiledSchema {
  return {
    schemaId: 'required_blocker_fixture',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    rules,
  };
}

const VALUES = {
  f_rows: [{ f_key: 'r1', f_amount: '10' }, { f_key: 'r2' }],
};

describe('a missing required member', () => {
  it('is one blocker that names the field and the row, and the only cause of BLOCKED', () => {
    const compiled = schema([requiredAmount()]);
    const state = describeFormState(compiled, { values: VALUES, access: ACCESS });

    // The rule's condition fired; the report says PASS. The missing value is not a rule
    // failure, which is why it needs its own blocker kind.
    expect(state.report.rules.find((rule) => rule.ruleId === 'r_amount_required')?.status).toBe(
      'PASS',
    );
    expect(state.report.diagnostics).toEqual([]);
    expect(state.gates).toEqual([]);
    expect(state.screens).toEqual([]);
    expect(state.blockers).toEqual([
      { kind: 'required', fieldId: 'f_amount', rowKey: 'r2', rowName: 'r2' },
    ]);
    expect(state.verdict).toBe('BLOCKED');
    expect(state.ready).toBe(false);
  });

  it('is gone once the row holds the value, leaving SUBMIT', () => {
    const compiled = schema([requiredAmount()]);
    const state = describeFormState(compiled, {
      values: {
        f_rows: [
          { f_key: 'r1', f_amount: '10' },
          { f_key: 'r2', f_amount: '12' },
        ],
      },
      access: ACCESS,
    });

    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
    expect(state.ready).toBe(true);
  });

  it('uses the message a required rule declared instead of silently ignoring it', () => {
    const compiled = schema([requiredAmount('required.amount')]);
    const state = describeFormState(compiled, { values: VALUES, access: ACCESS });

    expect(state.fields.find((field) => field.fieldId === 'f_amount')?.rows?.[1]).toMatchObject({
      rowKey: 'r2',
      requiredMessageKey: 'required.amount',
    });
    expect(state.blockers).toEqual([
      {
        kind: 'required',
        fieldId: 'f_amount',
        rowKey: 'r2',
        rowName: 'r2',
        messageKey: 'required.amount',
      },
    ]);
  });

  it('names a field-level requirement at its own binding, without a row', () => {
    const compiled = schema(
      [
        {
          ruleId: 'r_name_required',
          kind: 'required',
          scope: 'field',
          fieldId: 'f_name',
          evaluateOn: 'client',
          expr: TRUE,
        },
      ],
      [{ fieldId: 'f_name', primitive: 'string', control: 'text' }],
    );
    const state = describeFormState(compiled, {
      values: {},
      access: [{ fieldId: 'f_name', access: 'read_write' }],
    });
    expect(state.blockers).toEqual([{ kind: 'required', fieldId: 'f_name' }]);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('omits the row name when the key is an id the host minted', () => {
    // The rule the derivation follows: a row name is emitted exactly when the row's identity is
    // a value a person can read. A natural key is that value; an assigned key addresses the row
    // and is never spoken, so the blocker names the row only by its row key.
    const compiled = schema([requiredAmount()], ASSIGNED_FIELDS);
    const state = describeFormState(
      compiled,
      {
        values: { f_rows: [{ f_amount: '10' }, {}] },
        access: ASSIGNED_ACCESS,
      },
      {},
      { identity: new Map([['f_rows', ['id-1', 'id-2']]]) },
    );

    expect(state.blockers).toEqual([{ kind: 'required', fieldId: 'f_amount', rowKey: 'id-2' }]);
    expect(state.verdict).toBe('BLOCKED');
  });
});
