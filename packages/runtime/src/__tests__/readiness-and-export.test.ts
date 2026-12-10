import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canonicalHash,
  createAccessWindow,
  createEngine,
  describeFormState,
  evaluate,
  exportSubmission,
  gateInputHash,
  parseRestrictedJson,
  submissionVerdict,
} from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationEnv,
  EvaluationInput,
  FieldRef,
} from '@azx-pbc/axiom-runtime';

/**
 * A row-scoped redaction of an array is the whole declaration, `[ACCESS-3.1.2]`.
 *
 * The one access answer states it: `redactionOf` in `eval/access/window.ts` resolves a reference
 * whose field id is a declared array as the declaration itself, "because a list the server holds
 * part of is not one the device may receive", and `redactedFields()` therefore names the array and
 * every member of it. `describeFormState` reads that answer, so the derived field is
 * `{ kind: 'withheld', reason: 'redacted' }`.
 *
 * The submission projection re-derives the redaction from `input.redacted` with `fieldRefKeys`,
 * which keys the entries by `fieldKey` and never applies the array collapse. It therefore withholds
 * only the rows it can address, and on an assigned-row-key array (which the stateless door cannot
 * address at all, since it is given no manifest) it withholds nothing. These cases pin the
 * projection to the answer the rest of the runtime already states.
 */

const MARKER = 'MARKER-redacted-row-value-7f3e';

/** A record array whose natural key is its own `f_key` member. */
const NATURAL_FIELDS: readonly CompiledField[] = [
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

/** The same array with a host-assigned identity, so no row key comes from the record. */
const ASSIGNED_FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'assigned' },
    fields: [{ fieldId: 'f_cell', primitive: 'string', control: 'text' }],
  },
];

function schema(fields: readonly CompiledField[]): CompiledSchema {
  return { schemaId: 'export_redaction', schemaVersion: 1, exprVersion: 1, fields };
}

const OVERLAY: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_write',
  rules: [],
};

const NATURAL_INPUT: EvaluationInput = {
  values: {
    f_rows: [
      { f_key: 'r0', f_cell: 'zero' },
      { f_key: 'r1', f_cell: MARKER },
    ],
  },
  overlay: OVERLAY,
  redacted: [{ fieldId: 'f_rows', rowKey: 'r1' }],
};

const ASSIGNED_INPUT: EvaluationInput = {
  values: { f_rows: [{ f_cell: 'zero' }, { f_cell: MARKER }] },
  overlay: OVERLAY,
  redacted: [{ fieldId: 'f_rows', rowKey: 'row-1' }],
};

function gateSchema(fields: readonly CompiledField[]): CompiledSchema {
  const gateRule: CompiledRule = {
    ruleId: 'r_gate',
    kind: 'gate',
    scope: 'record',
    evaluateOn: 'client',
    severity: 'block',
    messageKey: 'gate.blocked',
    expr: { kind: 'literal', domain: 'boolean', value: true },
    gate: {
      hard: false,
      items: [
        {
          itemId: 'g_ok',
          expr: { kind: 'literal', domain: 'boolean', value: true },
          messageKey: 'gate.ok',
        },
      ],
    },
  };
  return {
    schemaId: 'export_redaction_gate',
    schemaVersion: 1,
    exprVersion: 1,
    primaryGateId: 'r_gate',
    fields,
    rules: [gateRule],
  };
}

describe('a redacted array never travels, whatever names its rows', () => {
  it('states the decision the projection must agree with', () => {
    const compiled = schema(NATURAL_FIELDS);
    // The one access answer: the whole declaration is redacted.
    expect([...createAccessWindow(compiled.fields, NATURAL_INPUT, {}).redactedFields()]).toEqual([
      'f_rows',
      'f_key',
      'f_cell',
    ]);
    // And the derivation reads it: the device was given no value for the array.
    const state = describeFormState(compiled, NATURAL_INPUT, { tier: 'client' });
    expect(state.fields.find((field) => field.fieldId === 'f_rows')).toMatchObject({
      value: { kind: 'withheld', reason: 'redacted' },
    });
  });

  it('withholds a natural-key array from the stateless export', () => {
    const exported = exportSubmission(schema(NATURAL_FIELDS), NATURAL_INPUT, { tier: 'client' });
    expect(exported['f_rows']).toBeUndefined();
  });

  it('withholds an assigned-key array from the stateless export', () => {
    const exported = exportSubmission(schema(ASSIGNED_FIELDS), ASSIGNED_INPUT, { tier: 'client' });
    expect(exported['f_rows']).toBeUndefined();
  });

  it('withholds it from the engine export too', () => {
    const engine = createEngine(schema(NATURAL_FIELDS), {
      input: NATURAL_INPUT,
      ports: {},
    });
    expect(engine.exportSubmission()['f_rows']).toBeUndefined();

    let nextId = 0;
    const assignedEngine = createEngine(schema(ASSIGNED_FIELDS), {
      input: ASSIGNED_INPUT,
      ports: { idFactory: () => `row-${String(nextId++)}` },
    });
    expect(assignedEngine.exportSubmission()['f_rows']).toBeUndefined();
  });

  it('withholds it from the values a SUBMIT verdict projects', () => {
    const decision = submissionVerdict(
      schema(NATURAL_FIELDS),
      { values: NATURAL_INPUT.values },
      { tier: 'client' },
      { overlay: OVERLAY, redacted: [{ fieldId: 'f_rows', rowKey: 'r1' }] },
    );
    expect(decision.outcome).toBe('SUBMIT');
    if (decision.outcome !== 'SUBMIT') return;
    expect(decision.values['f_rows']).toBeUndefined();

    const assignedDecision = submissionVerdict(
      schema(ASSIGNED_FIELDS),
      { values: ASSIGNED_INPUT.values },
      { tier: 'client' },
      { overlay: OVERLAY, redacted: [{ fieldId: 'f_rows', rowKey: 'row-1' }] },
    );
    expect(assignedDecision.outcome).toBe('SUBMIT');
    if (assignedDecision.outcome !== 'SUBMIT') return;
    expect(assignedDecision.values['f_rows']).toBeUndefined();
  });

  it('hashes an empty projection for gateInputHash when a row of an array is redacted', () => {
    const cases: readonly {
      readonly fields: readonly CompiledField[];
      readonly input: EvaluationInput;
    }[] = [
      { fields: NATURAL_FIELDS, input: NATURAL_INPUT },
      { fields: ASSIGNED_FIELDS, input: ASSIGNED_INPUT },
    ];
    for (const { fields, input } of cases) {
      const compiled = gateSchema(fields);
      const env: EvaluationEnv = { tier: 'client' };
      const report = evaluate(compiled, input, env);
      const expected = canonicalHash({
        values: input.values,
        projected: {},
        ...(input.redacted === undefined ? {} : { redacted: input.redacted }),
        tier: 'client',
        capabilities: [],
        gateStatus: 'PASS',
        gateItems: [{ itemId: 'g_ok', status: 'PASS' }],
        tables: [],
      });
      expect(gateInputHash(compiled, input, env, report, 'r_gate')).toBe(expected);
    }
  });

  it('keeps the field-wide case it already honours', () => {
    const exported = exportSubmission(
      schema(NATURAL_FIELDS),
      { ...NATURAL_INPUT, redacted: [{ fieldId: 'f_rows' }] },
      { tier: 'client' },
    );
    expect(exported['f_rows']).toBeUndefined();
  });
});

/**
 * A requirement over a value this device may not read is satisfied, not missing,
 * `[ACCESS-3.1.1]` — and `required_in` must answer the same thing the derivation does.
 *
 * `requiredStatus` in `eval/state/field-state.ts` reads presence: `present` and `unreadable`
 * satisfy a fired requirement, `redacted` is the server's handoff and `undetermined` is an open
 * question. `requiredIn`'s field branch asks the same `presence()`. Its **item** branch instead
 * reads the delivered row value (`const value = item[member]`), and a masked, hidden or stored
 * `write_only` member is removed from that value by the reader — so the requirement reads as
 * unmet for a cell that is present and merely unreadable.
 *
 * The document below is the committed `row-totals` fixture, which already asks
 * `required_in("step_rows")` in a hard gate over the step that holds its item-scope `required`
 * rule on `f_amount`. Only the access answer is added here.
 */
const ROW_TOTALS_DIR = path.resolve(
  import.meta.dirname,
  '../../../../spec/corpus/business-process/row-totals',
);

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCompiledSchema(value: unknown): value is CompiledSchema {
  return (
    isPlainRecord(value) &&
    typeof value['schemaId'] === 'string' &&
    typeof value['schemaVersion'] === 'number' &&
    value['exprVersion'] === 1 &&
    Array.isArray(value['fields'])
  );
}

function rowTotalsFixture(): {
  readonly artifact: CompiledSchema;
  readonly values: Readonly<Record<string, unknown>>;
} {
  const read = (file: string): unknown =>
    parseRestrictedJson(readFileSync(path.join(ROW_TOTALS_DIR, file), 'utf8'));
  const artifact = read('artifact.json');
  if (!isCompiledSchema(artifact)) throw new Error('row-totals/artifact.json is not an artifact');
  const vector = read('vector.json');
  const input = isPlainRecord(vector) ? vector['input'] : undefined;
  const values = isPlainRecord(input) ? input['values'] : undefined;
  if (!isPlainRecord(values)) throw new Error('row-totals/vector.json states no values');
  return { artifact, values };
}

function rowRecordsOf(
  values: Readonly<Record<string, unknown>>,
): readonly Record<string, unknown>[] {
  const raw = values['f_rows'];
  if (!Array.isArray(raw)) throw new Error('row-totals vector states no f_rows array');
  return raw.map((row) => {
    if (!isPlainRecord(row)) throw new Error('row-totals row is not a record');
    return { ...row };
  });
}

/** A per-record access answer that masks one declaration. */
const MASK_AMOUNT: AccessOverlay = {
  accessVersion: 1,
  defaultAccess: 'read_write',
  rules: [{ kind: 'exact', match: 'f_amount', access: 'masked' }],
};

function accessOverlayFor(access: 'masked' | 'hidden' | 'write_only'): AccessOverlay {
  return {
    accessVersion: 1,
    defaultAccess: 'read_write',
    rules: [{ kind: 'exact', match: 'f_amount', access }],
  };
}

function evaluationInputOf(
  values: Readonly<Record<string, unknown>>,
  options: {
    readonly overlay?: AccessOverlay;
    readonly redacted?: readonly FieldRef[];
  } = {},
): EvaluationInput {
  return {
    values,
    ...(options.overlay === undefined ? {} : { overlay: options.overlay }),
    ...(options.redacted === undefined ? {} : { redacted: options.redacted }),
  };
}

/** The gate item's status, from the sealed report. */
function rowTotalsItemStatus(
  artifact: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
  options: {
    readonly overlay?: AccessOverlay;
    readonly redacted?: readonly FieldRef[];
  } = {},
): string | undefined {
  const report = evaluate(artifact, evaluationInputOf(values, options));
  const section = report.gates?.['r_gate_rows'];
  const items = section !== undefined && 'items' in section ? section.items : [];
  return items.find((item) => item.itemId === 'g_required')?.status;
}

/** Every row's `missingRequired`, from the derived state. */
function rowTotalsRequiredStates(
  artifact: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
  options: {
    readonly overlay?: AccessOverlay;
    readonly redacted?: readonly FieldRef[];
  } = {},
): readonly string[] {
  const state = describeFormState(artifact, evaluationInputOf(values, options));
  const amount = state.fields.find((field) => field.fieldId === 'f_amount');
  return (amount?.rows ?? []).map((row) => row.missingRequired);
}

describe('required_in agrees with the requirement the derivation states', () => {
  it('counts a masked value that is present as satisfied', () => {
    const { artifact, values } = rowTotalsFixture();
    // The premise: presence is metadata, so the requirement is met for every row.
    expect(rowTotalsRequiredStates(artifact, values, { overlay: MASK_AMOUNT })).toEqual([
      'satisfied',
      'satisfied',
      'satisfied',
    ]);
    expect(rowTotalsItemStatus(artifact, values, { overlay: MASK_AMOUNT })).toBe('PASS');

    const state = describeFormState(artifact, evaluationInputOf(values, { overlay: MASK_AMOUNT }));
    expect(state.blockers.filter((blocker) => blocker.kind === 'gate')).toEqual([]);
  });

  it.each<'hidden' | 'write_only'>(['hidden', 'write_only'])(
    'counts a %s value that is present as satisfied',
    (access) => {
      const { artifact, values } = rowTotalsFixture();
      const overlay = accessOverlayFor(access);
      expect(rowTotalsRequiredStates(artifact, values, { overlay })).toEqual([
        'satisfied',
        'satisfied',
        'satisfied',
      ]);
      expect(rowTotalsItemStatus(artifact, values, { overlay })).toBe('PASS');

      const state = describeFormState(artifact, evaluationInputOf(values, { overlay }));
      expect(state.blockers.filter((blocker) => blocker.kind === 'gate')).toEqual([]);
    },
  );

  it('still fails a value the record does not hold', () => {
    const { artifact, values } = rowTotalsFixture();
    const stripped = {
      ...values,
      f_rows: rowRecordsOf(values).map((row) => {
        const { f_amount: _absent, ...rest } = row;
        return rest;
      }),
    };
    // The control: a genuinely missing amount is missing in both folds, so this case pins the
    // agreement rather than "required_in always passes".
    expect(rowTotalsRequiredStates(artifact, stripped)).toEqual(['missing', 'missing', 'missing']);
    expect(rowTotalsItemStatus(artifact, stripped)).toBe('FAIL');
  });

  it('fails a null item member when fillable', () => {
    const { artifact, values } = rowTotalsFixture();
    const nulled = {
      ...values,
      f_rows: rowRecordsOf(values).map((row, index) =>
        index === 0 ? { ...row, f_amount: null } : row,
      ),
    };
    expect(rowTotalsRequiredStates(artifact, nulled)).toEqual([
      'missing',
      'satisfied',
      'satisfied',
    ]);
    expect(rowTotalsItemStatus(artifact, nulled)).toBe('FAIL');
  });

  it('defers when a row member is redacted, agreeing with field-state derivation', () => {
    const { artifact, values } = rowTotalsFixture();
    const redacted: readonly FieldRef[] = [{ fieldId: 'f_amount', rowKey: 'R1' }];
    expect(rowTotalsRequiredStates(artifact, values, { redacted })).toEqual([
      'deferred',
      'satisfied',
      'satisfied',
    ]);
    expect(rowTotalsItemStatus(artifact, values, { redacted })).toBe('DEFERRED');

    const state = describeFormState(artifact, evaluationInputOf(values, { redacted }));
    expect(state.hasDeferredChecks).toBe(true);
    expect(state.blockers.filter((blocker) => blocker.kind === 'gate')).toEqual([]);
  });

  it('still checks a required cell when the natural key is withheld from every result', () => {
    const { artifact, values } = rowTotalsFixture();
    const stripped = {
      ...values,
      f_rows: rowRecordsOf(values).map((row, index) => {
        if (index !== 0) return row;
        const { f_amount: _absent, ...rest } = row;
        return rest;
      }),
    };
    const overlay: AccessOverlay = {
      accessVersion: 1,
      defaultAccess: 'read_write',
      rules: [{ kind: 'exact', match: 'f_row_code', access: 'masked' }],
    };
    const report = evaluate(artifact, evaluationInputOf(stripped, { overlay }));
    const required = report.rules.filter((rule) => rule.ruleId === 'r_f_amount_required');
    expect(required.map((rule) => [rule.rowKey, rule.status])).toEqual([
      [undefined, 'PASS'],
      [undefined, 'PASS'],
      [undefined, 'PASS'],
    ]);
    expect(rowTotalsItemStatus(artifact, stripped, { overlay })).toBe('FAIL');
  });

  it('answers UNKNOWN when an item-scoped computed target is undetermined', () => {
    const compiled: CompiledSchema = {
      schemaId: 'required_in_undetermined_item',
      schemaVersion: 1,
      exprVersion: 1,
      primaryGateId: 'r_gate',
      fields: [
        { fieldId: 'f_rate', primitive: 'decimal', control: 'decimal' },
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_code' },
          fields: [
            { fieldId: 'f_code', primitive: 'string', control: 'text' },
            { fieldId: 'f_qty', primitive: 'decimal', control: 'decimal' },
            { fieldId: 'f_total', primitive: 'decimal', control: 'decimal' },
          ],
        },
      ],
      layout: [
        {
          kind: 'wizard',
          children: [
            {
              kind: 'step',
              stepId: 's_rows',
              titleKey: 'step.rows',
              columns: 1,
              children: [{ kind: 'field', fieldId: 'f_rows', colSpan: 1 }],
            },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_total_compute',
          kind: 'compute',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_total',
          evaluateOn: 'client',
          expr: {
            kind: 'call',
            op: '*',
            args: [
              { kind: 'path', path: '$it.f_qty' },
              { kind: 'path', path: 'f_rate' },
            ],
          },
        },
        {
          ruleId: 'r_total_required',
          kind: 'required',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_total',
          evaluateOn: 'client',
          messageKey: 'validate.total_required',
          expr: { kind: 'literal', domain: 'boolean', value: true },
        },
        {
          ruleId: 'r_gate',
          kind: 'gate',
          scope: 'record',
          evaluateOn: 'client',
          severity: 'block',
          messageKey: 'gate.rows',
          expr: { kind: 'literal', domain: 'boolean', value: true },
          gate: {
            hard: true,
            items: [
              {
                itemId: 'g_required',
                messageKey: 'gate.item.required',
                expr: {
                  kind: 'call',
                  op: 'required_in',
                  args: [{ kind: 'literal', domain: 'string', value: 's_rows' }],
                },
              },
            ],
          },
        },
      ],
    };
    // f_rate is absent, so the item-scoped compute leaves f_total undetermined in every row.
    const input: EvaluationInput = {
      values: { f_rows: [{ f_code: 'R1', f_qty: '2' }] },
    };
    const report = evaluate(compiled, input, {});
    const gate = report.gates?.['r_gate'];
    const items = gate !== undefined && 'items' in gate ? gate.items : [];
    expect(items.find((item) => item.itemId === 'g_required')?.status).toBe('UNKNOWN');

    const state = describeFormState(compiled, input, {});
    const total = state.fields.find((field) => field.fieldId === 'f_total');
    expect((total?.rows ?? []).map((row) => row.missingRequired)).toEqual(['undetermined']);
    expect(state.blockers.filter((blocker) => blocker.kind === 'gate')).toEqual([]);
    expect(state.undeterminedChecks).toContainEqual({
      kind: 'gate',
      gateId: 'r_gate',
      itemId: 'g_required',
    });
  });
});
