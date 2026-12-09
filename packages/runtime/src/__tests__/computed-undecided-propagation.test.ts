import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { createEngine, evaluate } from '@azx-pbc/axiom-runtime';
import type { AccessEntry, CompiledField, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';

/**
 * An undecided computation is an open question, not a mismatch.
 *
 * The demo's site-visit total is a `compute` writer over the measure rows, and a
 * `validate` compares that total to the same sum. Adding a partly answered row makes the sum
 * undecided: the writer cannot produce a figure, so the comparison has no answer. The engine
 * must report `UNKNOWN` for both rules — not `FAIL` with the "does not match" message — and
 * readiness must state `UNDETERMINED`, not a blocking failure. A fully answered mismatch is a
 * decided `FAIL` and stays one, so the fix cannot quietly swallow a real disagreement.
 *
 * The semantics, stated once:
 *
 * - an absent or undetermined operand makes every expression that reads it undetermined, and a
 *   comparison with an undetermined side has no truth value at all;
 * - a `compute` writer whose expression is undetermined records the target as undetermined, so
 *   a later read of it is undetermined rather than the submitted value (`RULES-2.1.7`);
 * - `required` asks presence: a computed target whose value could not be produced is
 *   `undetermined`, which is neither `missing` nor satisfied.
 */

const DECIMAL = 'decimal' as const;

/** A schema whose computed total is a plain sum over the rows, and a rule that compares to it. */
function sumToSumDocument(): unknown {
  return {
    schemaId: 'computed_undecided_propagation',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        ],
      },
      { fieldId: 'f_total', primitive: DECIMAL, control: 'decimal' },
    ],
    rules: [
      {
        ruleId: 'r_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        evaluateOn: 'client',
        expr: 'sum(m in f_rows: m.f_qty)',
      },
      {
        ruleId: 'r_total_matches',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_total',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.total_matches',
        expr: 'f_total == sum(m in f_rows: m.f_qty)',
      },
    ],
    messages: { 'm.total_matches': { en: 'The total does not match the rows.' } },
  };
}

/**
 * A schema whose computed total counts square metres only while the rule compares to every
 * row, so a fully answered record is a genuine, decided mismatch.
 */
function unitsMismatchDocument(): unknown {
  return {
    schemaId: 'computed_decided_mismatch',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_unit', primitive: 'string', control: 'text' },
        ],
      },
      { fieldId: 'f_total', primitive: DECIMAL, control: 'decimal' },
    ],
    rules: [
      {
        ruleId: 'r_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        evaluateOn: 'client',
        expr: 'sum(m in f_rows: m.f_qty if m.f_unit == "sqm")',
      },
      {
        ruleId: 'r_total_matches',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_total',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.total_matches',
        expr: 'f_total == sum(m in f_rows: m.f_qty)',
      },
    ],
    messages: { 'm.total_matches': { en: 'The total does not match the rows.' } },
  };
}

/**
 * The same total, folded by a gate whose close-out item asks whether the comparison passed.
 *
 * A gate's surface verdict has no undecided arm (`gateOutcome` maps `UNKNOWN` to `BLOCKED`), so
 * readiness is the one place that can say "open question" instead of "cause the respondent got
 * wrong". The demo's summary painted the gate item's failure sentence for an undecided total;
 * the item must be an undetermined check, never a blocker.
 */
function gatedDocument(): unknown {
  return {
    schemaId: 'computed_undecided_gate',
    schemaVersion: 1,
    exprVersion: 1,
    primaryGateId: 'r_gate',
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          { fieldId: 'f_unit', primitive: 'string', control: 'text' },
        ],
      },
      { fieldId: 'f_total', primitive: DECIMAL, control: 'decimal' },
    ],
    rules: [
      {
        ruleId: 'r_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        evaluateOn: 'client',
        expr: 'sum(m in f_rows: m.f_qty if m.f_unit == "sqm")',
      },
      {
        ruleId: 'r_total_matches',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_total',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.total_matches',
        expr: 'f_total == sum(m in f_rows: m.f_qty)',
      },
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.gate',
        expr: 'true',
        gate: {
          hard: true,
          items: [
            { itemId: 'g_total', messageKey: 'm.gate_total', expr: 'rule_ok("r_total_matches")' },
          ],
        },
      },
    ],
    messages: {
      'm.total_matches': { en: 'The total does not match the rows.' },
      'm.gate': { en: 'The assessment is not ready.' },
      'm.gate_total': { en: 'The total does not match the square-metre rows.' },
    },
  };
}

function compiled(document: unknown): CompiledSchema {
  const result = compile(JSON.stringify(document));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.schema;
}

function ruleOf(report: ReturnType<typeof evaluate>, ruleId: string) {
  const rule = report.rules.find((entry) => entry.ruleId === ruleId);
  if (rule === undefined) throw new Error(`no rule ${ruleId} in the report`);
  return rule;
}

function visitFields(
  fields: readonly CompiledField[],
  visit: (field: CompiledField) => void,
): void {
  for (const field of fields) {
    visit(field);
    if (field.fields !== undefined) visitFields(field.fields, visit);
  }
}

/** The host answer that every declared field is editable, so a session can write its rows. */
function readWriteAccess(schema: CompiledSchema): readonly AccessEntry[] {
  const access: AccessEntry[] = [];
  visitFields(schema.fields, (field) =>
    access.push({ fieldId: field.fieldId, access: 'read_write' }),
  );
  return access;
}

function session(schema: CompiledSchema, values: Readonly<Record<string, WireValue>>) {
  return createEngine(schema, {
    input: { values, access: readWriteAccess(schema) },
    env: { tier: 'client' },
  });
}

describe('a computed total over a partly answered row', () => {
  const schema = compiled(sumToSumDocument());
  const partlyAnswered: Readonly<Record<string, WireValue>> = {
    f_rows: [{ f_code: 'a', f_qty: 24 }, { f_code: 'b' }],
  };

  it('reports the writer and the comparison undecided, not a mismatch', () => {
    const report = evaluate(schema, { values: partlyAnswered });
    expect(ruleOf(report, 'r_total').status).toBe('UNKNOWN');
    // The demo's defect: this rule said FAIL and painted "does not match". An undetermined
    // operand has no truth value, so the comparison must not claim the two sides disagree.
    expect(ruleOf(report, 'r_total_matches').status).toBe('UNKNOWN');
    expect(ruleOf(report, 'r_total_matches').messageKey).toBe('m.total_matches');
    expect(report.status).toBe('UNKNOWN');
    expect(report.diagnostics).toEqual([]);
  });

  it('states UNDETERMINED for the record and leaves the blocker list empty', () => {
    const engine = session(schema, partlyAnswered);
    const form = engine.getFormState();

    expect(form.verdict).toBe('UNDETERMINED');
    expect(form.blockers).toEqual([]);
    expect(form.undeterminedChecks).toContainEqual({
      kind: 'rule',
      ruleId: 'r_total_matches',
      fieldId: 'f_total',
      messageKey: 'm.total_matches',
    });
    // The writer produced nothing; the target is undetermined, and no submitted value stands in.
    expect(form.undeterminedComputations).toEqual([{ fieldId: 'f_total' }]);
    expect(engine.getField('f_total').computation).toEqual({
      kind: 'undetermined',
      status: 'UNKNOWN',
    });
  });
});

describe('a fully answered row that genuinely mismatches', () => {
  const schema = compiled(unitsMismatchDocument());
  const answered: Readonly<Record<string, WireValue>> = {
    f_rows: [
      { f_code: 'a', f_qty: 24, f_unit: 'sqm' },
      { f_code: 'b', f_qty: 4, f_unit: 'lm' },
    ],
  };

  it('still reports a decided FAIL with the declared mismatch message', () => {
    const report = evaluate(schema, { values: answered });
    expect(ruleOf(report, 'r_total').status).toBe('PASS');
    expect(ruleOf(report, 'r_total').value).toBe('24');
    expect(ruleOf(report, 'r_total_matches').status).toBe('FAIL');
    expect(ruleOf(report, 'r_total_matches').messageKey).toBe('m.total_matches');
    expect(report.status).toBe('FAIL');
  });

  it('states BLOCKED with the rule as the named cause', () => {
    const engine = session(schema, answered);
    const form = engine.getFormState();
    expect(form.verdict).toBe('BLOCKED');
    expect(form.blockers).toContainEqual({
      kind: 'rule',
      ruleId: 'r_total_matches',
      fieldId: 'f_total',
      messageKey: 'm.total_matches',
    });
  });
});

describe('the aggregate family over an undecided element', () => {
  const schema = compiled({
    schemaId: 'aggregate_undecided_element',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_a', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_absent', primitive: 'integer', control: 'integer' },
    ],
    rules: [
      {
        ruleId: 'r_sum',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.sum',
        expr: 'sum([f_a, f_absent]) == 0',
      },
      {
        ruleId: 'r_avg',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.avg',
        expr: 'avg([f_a, f_absent]) == 0',
      },
    ],
    messages: {
      'm.sum': { en: 'sum' },
      'm.avg': { en: 'avg' },
    },
  });

  it('is undecided for sum, sum and avg, never a zero or a partial total', () => {
    const report = evaluate(schema, { values: { f_a: 1 } });
    for (const ruleId of ['r_sum', 'r_avg']) {
      expect(ruleOf(report, ruleId).status, ruleId).toBe('UNKNOWN');
    }
    expect(report.status).toBe('UNKNOWN');
    expect(report.diagnostics).toEqual([]);
  });
});

describe('a compute writer whose input is undecided', () => {
  const schema = compiled(sumToSumDocument());

  it('records the target undetermined and reports its own rule undecided', () => {
    const report = evaluate(schema, { values: { f_rows: [{ f_code: 'a' }] } });
    const compute = ruleOf(report, 'r_total');
    expect(compute.kind).toBe('compute');
    expect(compute.status).toBe('UNKNOWN');
    // The target is not a submitted value that happened to be empty; the writer owns it and
    // wrote no figure.
    expect(compute.value).toBeNull();
  });

  it('propagates DEFERRED for an input this device was not given', () => {
    const report = evaluate(schema, {
      values: { f_rows: [{ f_code: 'a', f_qty: 24 }] },
      redacted: [{ fieldId: 'f_rows' }],
    });
    expect(ruleOf(report, 'r_total').status).toBe('DEFERRED');
    expect(ruleOf(report, 'r_total_matches').status).toBe('DEFERRED');
    expect(report.status).toBe('DEFERRED');
  });
});

describe('required over a computed undecided value', () => {
  const schema = compiled({
    schemaId: 'computed_required_undecided',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        ],
      },
      {
        fieldId: 'f_total',
        primitive: DECIMAL,
        control: 'decimal',
        required: true,
        requiredMessageKey: 'm.total_required',
      },
    ],
    rules: [
      {
        ruleId: 'r_total',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_total',
        evaluateOn: 'client',
        expr: 'sum(m in f_rows: m.f_qty)',
      },
      {
        ruleId: 'r_total_matches',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_total',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.total_matches',
        expr: 'f_total == sum(m in f_rows: m.f_qty)',
      },
    ],
    messages: {
      'm.total_matches': { en: 'The total does not match the rows.' },
      'm.total_required': { en: 'The total is required.' },
    },
  });

  it('is undetermined presence, never a missing required value', () => {
    const engine = session(schema, { f_rows: [{ f_code: 'a', f_qty: 24 }, { f_code: 'b' }] });
    const field = engine.getField('f_total');

    expect(field.required).toBe(true);
    expect(field.missingRequired).not.toBe('missing');
    expect(field.missingRequired).toBe('undetermined');
    const required = engine.report().rules.find((rule) => rule.ruleId === 'r_f_total_required');
    // The requirement's condition held (the field is declared required), so the rule itself
    // passed; the open question is presence, stated in `undeterminedChecks`, and it does not
    // become a missing-value blocker.
    expect(required?.status).toBe('PASS');
    const form = engine.getFormState();
    expect(form.verdict).toBe('UNDETERMINED');
    expect(form.blockers).toEqual([]);
    expect(form.undeterminedChecks).toContainEqual({
      kind: 'required',
      fieldId: 'f_total',
      messageKey: 'm.total_required',
    });
  });
});

describe('a gate item over an undecided comparison', () => {
  const schema = compiled(gatedDocument());

  it('is an open question, never a blocker carrying the failure sentence', () => {
    const engine = session(schema, {
      f_rows: [{ f_code: 'a', f_qty: 24, f_unit: 'sqm' }, { f_code: 'b' }],
    });
    const report = engine.report();
    const gate = report.gates?.['r_gate'];
    const item =
      gate !== undefined && 'items' in gate
        ? gate.items.find((entry) => entry.itemId === 'g_total')
        : undefined;
    // The rule did not decide, so the item that folds it did not either.
    expect(item?.status).toBe('UNKNOWN');

    const form = engine.getFormState();
    expect(form.verdict).toBe('UNDETERMINED');
    // The demo's defect: this list held the UNKNOWN item with its "does not match" message, so
    // the host painted a refusal the pass never reached.
    expect(form.blockers.some((blocker) => blocker.kind === 'gate')).toBe(false);
    expect(form.undeterminedChecks).toContainEqual({
      kind: 'gate',
      gateId: 'r_gate',
      itemId: 'g_total',
    });
  });

  it('still names a decided gate-item failure as the blocker', () => {
    const engine = session(schema, {
      f_rows: [
        { f_code: 'a', f_qty: 24, f_unit: 'sqm' },
        { f_code: 'b', f_qty: 4, f_unit: 'lm' },
      ],
    });
    const form = engine.getFormState();
    expect(form.verdict).toBe('BLOCKED');
    expect(form.blockers).toContainEqual({
      kind: 'gate',
      gateId: 'r_gate',
      itemId: 'g_total',
      messageKey: 'm.gate_total',
      fields: [{ fieldId: 'f_qty' }, { fieldId: 'f_rows' }, { fieldId: 'f_total' }],
    });
    expect(form.undeterminedChecks).not.toContainEqual({
      kind: 'gate',
      gateId: 'r_gate',
      itemId: 'g_total',
    });
  });
});
