import { describe, expect, it } from 'vitest';
import { compile, compileExpr } from '@azx-pbc/axiom-compiler';
import {
  AxiomError,
  evaluate,
  evaluateExpr,
  exportSubmission,
  toWireValue,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';

/**
 * `timeslot` is a wire primitive, not a declared record: its four members are part of the
 * language, so `f_slot.localDate` is a member read on a value rather than a path into a
 * record. `localDate` is the host's commitment in the service timezone — Axiom carries no
 * timezone database — while `start < end` it can and does verify.
 */

const slot: WireValue = {
  slotId: 'slot_0900',
  localDate: '2026-11-20',
  start: '2026-11-20T09:00:00.000Z',
  end: '2026-11-20T10:00:00.000Z',
};

function document(rules: readonly Record<string, unknown>[]): Record<string, unknown> {
  return {
    schemaId: 'demo_timeslot',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_slot', primitive: 'timeslot', control: 'timeslot' },
      { fieldId: 'f_visit_date', primitive: 'date', control: 'date' },
    ],
    messages: Object.fromEntries(
      rules.map((rule) => [rule['messageKey'], { en: 'The slot is not acceptable.' }]),
    ),
    rules,
  };
}

function validateRule(ruleId: string, expr: string): Record<string, unknown> {
  return {
    ruleId,
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_slot',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: `validate.${ruleId}`,
    expr,
  };
}

function compileDocument(schema: Record<string, unknown>): CompiledSchema {
  const result = compile(JSON.stringify(schema));
  if (!result.ok) {
    throw new Error(
      `the fixture document did not compile: ${result.diagnostics.map((entry) => `${entry.code} ${entry.detail}`).join('; ')}`,
    );
  }
  return result.schema;
}

describe('the timeslot primitive', () => {
  const schema = compileDocument(
    document([
      validateRule('r_slot_id', 'f_slot.slotId == "slot_0900"'),
      validateRule('r_range', 'f_slot.start < f_slot.end'),
      // `localDate` is the service-local civil date of `start`, so it is comparable to the
      // date the host filed the record under — the expression the scheduler author writes.
      validateRule('r_local_date', 'f_slot.localDate == f_visit_date'),
      // Reads the whole slot, so the value is validated as the closed shape it is.
      validateRule('r_slot_present', 'present(f_slot)'),
    ]),
  );

  it('evaluates every declared member and compares the two instants', () => {
    const report = evaluate(schema, { values: { f_slot: slot, f_visit_date: '2026-11-20' } }, {});
    expect(report.diagnostics).toEqual([]);
    expect(
      report.rules.filter((rule) => rule.status !== 'PASS').map((rule) => rule.ruleId),
    ).toEqual([]);
  });

  it('names the field, never the member, in the access projection', () => {
    const report = evaluate(schema, { values: { f_slot: slot, f_visit_date: '2026-11-20' } }, {});
    expect(report.access.map((entry) => entry.fieldId)).toContain('f_slot');
  });

  it('is a compile error to read a member the primitive does not declare', () => {
    const refused = compile(
      JSON.stringify(document([validateRule('r_bad', 'f_slot.slotName == "x"')])),
    );
    expect(refused.ok ? [] : refused.diagnostics.map((entry) => entry.code)).toContain(
      'UNKNOWN_IDENTIFIER',
    );
  });

  it.each([
    ['starting when it ends', '2026-11-20T09:00:00.000Z', '2026-11-20T09:00:00.000Z'],
    ['ending before it starts', '2026-11-20T10:00:00.000Z', '2026-11-20T09:00:00.000Z'],
  ])('refuses a slot %s', (_label, start, end) => {
    expect(() =>
      toWireValue({ ...(slot as Record<string, unknown>), start, end }, 'f_slot', {
        primitive: 'timeslot',
      }),
    ).toThrow(/timeslot\.start must be before timeslot\.end/);
  });

  it('refuses a reversed range that arrives as a session value', () => {
    // A member read validates the member (`start` alone parses as an instant); reading the slot
    // as a value reaches `checkTimeslot`, so an authored range clause cannot be the only thing
    // standing between a session and a slot that ends before it starts.
    const reversed = {
      ...(slot as Record<string, unknown>),
      start: '2026-11-20T10:00:00.000Z',
      end: '2026-11-20T09:00:00.000Z',
    };
    const report = evaluate(
      schema,
      { values: { f_slot: reversed, f_visit_date: '2026-11-20' } },
      {},
    );
    expect(report.diagnostics.map((entry) => entry.code)).toContain('ENGINE_ERROR');
    // The submission projection reads every field as a value, so it refuses the same slot.
    expect(() => exportSubmission(schema, { values: { f_slot: reversed } })).toThrow(AxiomError);
  });

  it('refuses a malformed slot at the boundary rather than accepting a lookalike', () => {
    for (const broken of [
      { ...(slot as Record<string, unknown>), slotId: '' },
      { ...(slot as Record<string, unknown>), localDate: '2026-02-30' },
      { ...(slot as Record<string, unknown>), start: '2026-11-20T09:00:00Z' },
      { ...(slot as Record<string, unknown>), extra: 'x' },
    ]) {
      expect(() => toWireValue(broken, 'f_slot', { primitive: 'timeslot' })).toThrow(AxiomError);
    }
  });

  it('reads a slot as an intrinsic member without a declared record', () => {
    const declarations = {
      fields: [{ fieldId: 'f_slot', primitive: 'timeslot' as const, control: 'timeslot' as const }],
    };
    const compiled = compileExpr('f_slot.start < f_slot.end', declarations);
    if (!compiled.ok) throw new Error('the member expression did not compile');
    const result = evaluateExpr(compiled.expression, { values: { f_slot: slot } }, {});
    expect(result).toMatchObject({ kind: 'outcome', outcome: 'PASS', value: true });
  });
});
