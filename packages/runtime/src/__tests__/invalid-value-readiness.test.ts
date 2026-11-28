import { describe, expect, it } from 'vitest';
import { describeFormState, evaluateReadiness } from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledRule, CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * A value the declaration refuses is a decided failure, not an absence.
 *
 * `describeFormState` reads each declared value tolerantly: a host is displaying the form, so a
 * refusal must not throw. The old path caught the reader's `ENGINE_ERROR` and returned
 * `undefined`, which made the field look absent and left readiness free to say `SUBMIT` — on a
 * record the declaration had just refused. The contract now stated in `field-state.ts` is that
 * the refusal is the field's decided failure: the field carries the reader's diagnostic (code,
 * block severity, path, cause) and readiness states a blocker naming the field.
 *
 * `evaluateSubmission` already refused these same bodies at the record boundary; these cases pin
 * the tolerant derivation to the same answer, because a host renders readiness rather than
 * catching the boundary.
 */

const SCHEMA_ID = 'invalid_value_readiness';

function schema(
  fields: readonly CompiledField[],
  rules: readonly CompiledRule[] = [],
): CompiledSchema {
  return { schemaId: SCHEMA_ID, schemaVersion: 1, exprVersion: 1, fields, rules };
}

const MONEY: CompiledField = {
  fieldId: 'f_money',
  primitive: 'money',
  control: 'money',
  currency: 'AUD',
  scale: 2,
};

const QUANTITY: CompiledField = {
  fieldId: 'f_qty',
  primitive: 'quantity',
  control: 'quantity',
  units: ['sqm', 'lm'],
  scale: 2,
};

const DURATION: CompiledField = {
  fieldId: 'f_dur',
  primitive: 'duration',
  control: 'duration',
  unit: 'minutes',
};

interface RefusalCase {
  readonly label: string;
  readonly field: CompiledField;
  readonly value: unknown;
  /** The path the wire reader names for the refusal. */
  readonly path: string;
  /** A phrase of the value-free cause the reader states. */
  readonly cause: string;
}

const CASES: readonly RefusalCase[] = [
  {
    label: 'a money value whose scale disagrees with the declaration',
    field: MONEY,
    value: { minor: '200', currency: 'AUD', scale: 3 },
    path: '$.values.f_money',
    cause: 'money scale 3 disagrees with the declared 2',
  },
  {
    label: 'a quantity value with more fractional digits than the declared scale',
    field: QUANTITY,
    value: { value: '2.555', unit: 'sqm' },
    path: '$.values.f_qty.value',
    cause: '3 fractional digits',
  },
  {
    label: 'a quantity value whose unit is outside the declared list',
    field: QUANTITY,
    value: { value: '2', unit: 'kg' },
    path: '$.values.f_qty.unit',
    cause: 'quantity unit kg is not one of the declared units sqm, lm',
  },
  {
    label: 'a duration value whose unit disagrees with the declaration',
    field: DURATION,
    value: { amount: 5, unit: 'hours' },
    path: '$.values.f_dur.unit',
    cause: 'duration unit hours disagrees with the declared minutes',
  },
];

describe('a value the declaration refuses', () => {
  it.each(CASES)('is a decided failure of the field: $label', ({ field, value, path, cause }) => {
    const compiled = schema([field]);
    const state = describeFormState(compiled, { values: { [field.fieldId]: value } });
    const [entry] = state.fields;
    if (entry === undefined) throw new Error('the derivation stated no field');

    // The report is the rules fold and declares no rule for this value, so it still says PASS.
    // The refusal is a derived fact, and the field states it rather than the record boundary.
    expect(state.report.status).toBe('PASS');
    expect(state.report.diagnostics).toEqual([]);

    // The value is not deliverable — no canonical wire value exists — but it is not absent
    // either: the field carries the reader's diagnostic at the path it refused.
    expect(entry.value).toEqual({ kind: 'absent' });
    expect(entry.refusal?.code).toBe('ENGINE_ERROR');
    expect(entry.refusal?.severity).toBe('block');
    expect(entry.refusal?.fieldId).toBe(field.fieldId);
    expect(entry.refusal?.path).toBe(path);
    expect(entry.refusal?.detail).toContain(cause);

    // Readiness must not propose the record: the blocker names the field and the member.
    expect(state.blockers).toEqual([{ kind: 'invalidOption', fieldId: field.fieldId, path }]);
    expect(state.ready).toBe(false);
    expect(state.verdict).toBe('BLOCKED');

    // The admission-only door states the same verdict and names the same cause, so a host that
    // never derives the fields still cannot read this record as submittable.
    const readiness = evaluateReadiness(compiled, { values: { [field.fieldId]: value } });
    expect(readiness.blockers).toEqual([{ kind: 'invalidOption', fieldId: field.fieldId, path }]);
    expect(readiness.verdict).toBe('BLOCKED');
  });

  it('keeps the refusal reachable when the option also declares availability', () => {
    const choice: CompiledField = {
      fieldId: 'f_choice',
      primitive: 'string',
      control: 'select',
      options: [
        {
          code: 'gold',
          labelKey: 'option.gold',
          availableWhen: { kind: 'literal', domain: 'boolean', value: false },
        },
      ],
    };
    const state = describeFormState(schema([choice]), { values: { f_choice: 42 } });
    expect(state.blockers).toEqual([
      { kind: 'invalidOption', fieldId: 'f_choice', path: '$.values.f_choice' },
    ]);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('keeps row availability and row refusals independent', () => {
    const rows: CompiledField = {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_id' },
      fields: [
        { fieldId: 'f_row_id', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_choice',
          primitive: 'string',
          control: 'select',
          options: [
            {
              code: 'gold',
              labelKey: 'option.gold',
              availableWhen: { kind: 'literal', domain: 'boolean', value: false },
            },
          ],
        },
      ],
    };
    const state = describeFormState(schema([rows]), {
      values: {
        f_rows: [
          { f_row_id: 'valid', f_choice: 'gold' },
          { f_row_id: 'invalid', f_choice: 42 },
        ],
      },
    });
    expect(state.blockers).toEqual([
      { kind: 'unavailableOption', fieldId: 'f_choice', rowKey: 'valid', code: 'gold' },
      // The container states its own refusal as well: one cell it carries was refused, and that
      // read is the container's, not only the member's. Both statements predate availability —
      // an artifact that declares none states the same pair — so this case pins that the refused
      // row still answers, not how many sentences one refusal earns.
      { kind: 'invalidOption', fieldId: 'f_rows', path: '$.values.f_rows[1].f_choice' },
      {
        kind: 'invalidOption',
        fieldId: 'f_choice',
        rowKey: 'invalid',
        path: '$.values.f_choice',
      },
    ]);
    // The refused cell states no held code, so the option's decided-false condition still answers
    // for that row while nothing there is held: availability is a fact about the option, and the
    // blocker is a fact about the value. The valid row beside it keeps the alternative it holds.
    expect(
      state.fields
        .find((field) => field.fieldId === 'f_choice')
        ?.rows?.map((row) => [row.rowKey, row.unavailableOptions]),
    ).toEqual([
      ['valid', [{ code: 'gold', state: 'unavailable' }]],
      ['invalid', [{ code: 'gold', state: 'unavailable' }]],
    ]);
    expect(state.verdict).toBe('BLOCKED');
  });

  it('does not restate a refusal a rule already blocks on', () => {
    // One mistake, one cause: a rule that reads the refused value already reports `UNKNOWN` with
    // a block `ENGINE_ERROR`, so the derivation states the refusal on the field — the reason the
    // rule could not decide — without adding a second blocker for the same value.
    const read: CompiledRule = {
      ruleId: 'r_qty',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_qty',
      severity: 'block',
      messageKey: 'validate.qty',
      evaluateOn: 'client',
      expr: { kind: 'path', path: 'f_qty' },
    };
    const state = describeFormState(schema([QUANTITY], [read]), {
      values: { f_qty: { value: '2', unit: 'kg' } },
    });
    expect(state.blockers).toEqual([
      { kind: 'rule', ruleId: 'r_qty', fieldId: 'f_qty', messageKey: 'validate.qty' },
    ]);
    expect(state.verdict).toBe('BLOCKED');
    expect(state.fields[0]?.refusal?.path).toBe('$.values.f_qty.unit');
  });

  it('keeps a valid value unaffected, so the blocker is the refusal and not the field', () => {
    const state = describeFormState(schema([MONEY]), {
      values: { f_money: { minor: '200', currency: 'AUD', scale: 2 } },
    });
    const [entry] = state.fields;
    if (entry === undefined) throw new Error('the derivation stated no field');
    expect(entry.refusal).toBeUndefined();
    expect(entry.value).toEqual({
      kind: 'value',
      value: { minor: '200', currency: 'AUD', scale: 2 },
    });
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });

  it('does not disclose the refusal of a value the access answer withholds', () => {
    // A masked value is one this device may not read, so neither its value nor the reader's
    // cause may reach the derived state — the refusal would be a side channel around masking.
    const state = describeFormState(schema([QUANTITY]), {
      values: { f_qty: { value: '2', unit: 'kg' } },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_qty', access: 'masked' }],
      },
    });
    const [entry] = state.fields;
    if (entry === undefined) throw new Error('the derivation stated no field');
    expect(entry.refusal).toBeUndefined();
    expect(entry.value).toEqual({ kind: 'withheld', reason: 'masked' });
    expect(state.blockers).toEqual([]);
    expect(state.verdict).toBe('SUBMIT');
  });
});
