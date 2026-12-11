import { describe, expect, it } from 'vitest';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  Diagnostic,
} from '@azx-pbc/axiom-runtime';
import { restrictedCanonicalizations, sealsPerformed } from '../testing.js';
import { createEngine } from '../eval/engine/index.js';
import { evaluate } from '../eval/evaluate.js';
import type { RuleContribution } from '../eval/report/assemble.js';
import { Evaluation } from '../eval/rule/runner.js';

/**
 * Report assembly: the cost of ranking diagnostics and the seal's place in a pass.
 *
 * A report is assembled on every keystroke a session commits, and once per stateless
 * evaluation. The diagnostics it already holds are facts, not work: re-reading each one's
 * canonical text to rank it made a pass over a form with ninety-eight diagnostics spend
 * ninety-eight canonicalisations, which was measured at roughly a third of that pass. These
 * cases pin the count rather than a duration, so a cache that regresses fails here on every
 * machine.
 *
 * Every module is imported from source here, not from the built package: the counters are module
 * state, and a test that read `restrictedCanonicalizations` from the built `/testing` door while
 * driving a source `Evaluation` would count zero whatever the code did. `../testing.js` is the
 * source door, so the test and the counter share one module instance.
 */

/** A record of `count` fields, each read by its own warn rule. */
function fieldsAndRules(
  count: number,
  extra: readonly CompiledField[] = [],
): {
  readonly fields: readonly CompiledField[];
  readonly rules: readonly CompiledRule[];
} {
  const fields: CompiledField[] = Array.from({ length: count }, (_unused, index) => ({
    fieldId: `f_${String(index).padStart(3, '0')}`,
    primitive: 'string' as const,
    control: 'text' as const,
  }));
  const rules: CompiledRule[] = fields.map((field, index) => ({
    ruleId: `r_${String(index).padStart(3, '0')}`,
    kind: 'validate' as const,
    scope: 'field' as const,
    fieldId: field.fieldId,
    severity: 'warn' as const,
    evaluateOn: 'client' as const,
    messageKey: 'validate.any',
    expr: { kind: 'path' as const, path: field.fieldId },
  }));
  return { fields: [...fields, ...extra], rules };
}

/** The values and masked access that make every rule above record `ACCESS_DENIED`. */
function maskedRecord(count: number): {
  readonly values: Readonly<Record<string, unknown>>;
  readonly access: readonly { readonly fieldId: string; readonly access: 'masked' }[];
} {
  const values: Record<string, unknown> = {};
  const access: { fieldId: string; access: 'masked' }[] = [];
  for (let index = 0; index < count; index += 1) {
    const fieldId = `f_${String(index).padStart(3, '0')}`;
    values[fieldId] = 'x';
    access.push({ fieldId, access: 'masked' });
  }
  return { values, access };
}

/** A diagnostic of one code and rule, so a case can shape the rank it wants. */
function diagnostic(overrides: Partial<Diagnostic> = {}): Diagnostic {
  return {
    code: 'ACCESS_DENIED',
    severity: 'warn',
    messageKey: 'runtime.access_denied',
    ...overrides,
  };
}

/** One rule's contribution, holding only the diagnostics a case is about. */
function contribution(ruleId: string, diagnostics: readonly Diagnostic[]): RuleContribution {
  return {
    ruleId,
    evaluation: { results: [] },
    considered: [],
    diagnostics,
    lookups: [],
  };
}

describe('the canonical cost of ranking diagnostics', () => {
  it('canonicalises none of a report whose diagnostics all rank distinctly', () => {
    const { fields, rules } = fieldsAndRules(98);
    const compiled: CompiledSchema = {
      schemaId: 'diagnostics_rank',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules,
    };
    const record = maskedRecord(98);
    // The first evaluation derives the artifact's hashes; the second is the pass under test.
    evaluate(compiled, record, {});
    const before = restrictedCanonicalizations();
    const report = evaluate(compiled, record, {});
    const canonicalisations = restrictedCanonicalizations() - before;

    expect(report.diagnostics).toHaveLength(98);
    // A diagnostic's rank is `(code, ruleId, fieldId, itemId)`, and its canonical text is only
    // the tiebreak. Every one of the ninety-eight ranks distinctly, so the tiebreak is never
    // read: the previous assembly canonicalised all ninety-eight.
    expect(canonicalisations).toBe(0);
  });

  it('reads the canonical text only where two diagnostics tie, once per object', () => {
    const compiled: CompiledSchema = {
      schemaId: 'diagnostics_tie',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_a', primitive: 'string', control: 'text' }],
      rules: [],
    };
    const evaluation = new Evaluation(compiled, { values: {} }, {});
    const first = diagnostic({ ruleId: 'r_a', fieldId: 'f_a' });
    // The same fact stated twice by two evaluations of one rule, which is the shape a session
    // replays: both carry the same rank, so only their canonical text can tell them apart.
    const same = diagnostic({ ruleId: 'r_a', fieldId: 'f_a' });
    const other = diagnostic({ ruleId: 'r_b', fieldId: 'f_a' });

    const before = restrictedCanonicalizations();
    const body = evaluation.assembleBody([
      contribution('r_a', [first, same, first]),
      contribution('r_b', [other]),
    ]);
    const canonicalisations = restrictedCanonicalizations() - before;

    // The repeated object and the identical record collapse to one fact, and `r_a` precedes
    // `r_b` because the rank is the rule id after the code.
    expect(body.diagnostics).toEqual([first, other]);
    // Two distinct objects, two tokens: the memo is what keeps the repeated object and every
    // later comparison at zero. Without it a sort of the tied group would canonicalise per
    // comparison.
    expect(canonicalisations).toBe(2);
  });

  it('ranks by code, rule, field and item before the text, whatever order they arrive in', () => {
    const compiled: CompiledSchema = {
      schemaId: 'diagnostics_order',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_a', primitive: 'string', control: 'text' }],
      rules: [],
    };
    const evaluation = new Evaluation(compiled, { values: {} }, {});
    const earlierRule = diagnostic({ code: 'STALE_DATA', ruleId: 'r_a' });
    const laterRule = diagnostic({ code: 'STALE_DATA', ruleId: 'r_b' });
    const earlierCode = diagnostic({ code: 'ACCESS_DENIED', ruleId: 'r_z' });
    const withField = diagnostic({ code: 'STALE_DATA', ruleId: 'r_b', fieldId: 'f_a' });
    const body = evaluation.assembleBody([
      contribution('r_b', [withField, laterRule]),
      contribution('r_a', [earlierRule, earlierCode]),
    ]);
    expect(body.diagnostics).toEqual([earlierCode, earlierRule, laterRule, withField]);
  });
});

describe('the seal outside the pass', () => {
  it('seals and canonicalises nothing on a keystroke that reassembles cached diagnostics', () => {
    // One writable field whose rule moves, beside ninety-eight masked fields whose diagnostics
    // never change: the keystroke re-runs one contribution and replays the other ninety-eight
    // facts, so the whole assembled body is rebuilt around them on every pass.
    const inputField: CompiledField = {
      fieldId: 'f_input',
      primitive: 'decimal',
      control: 'decimal',
    };
    const { fields, rules } = fieldsAndRules(98, [inputField]);
    const compiled: CompiledSchema = {
      schemaId: 'diagnostics_session',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules: [
        ...rules,
        {
          ruleId: 'r_input',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_input',
          severity: 'warn',
          evaluateOn: 'client',
          messageKey: 'validate.any',
          expr: {
            kind: 'compare',
            op: '>',
            args: [
              { kind: 'path', path: 'f_input' },
              { kind: 'literal', domain: 'decimal', value: '0' },
            ],
          },
        },
      ],
    };
    const masked = maskedRecord(98);
    const engine = createEngine(compiled, {
      input: {
        values: { ...masked.values, f_input: '1' },
        access: [...masked.access, { fieldId: 'f_input', access: 'read_write' }],
      },
      ports: {},
    });
    engine.getFormState();

    for (let index = 2; index < 10; index += 1) {
      const beforeCanonicalisations = restrictedCanonicalizations();
      const beforeSeals = sealsPerformed();
      engine.setValue({ fieldId: 'f_input' }, String(index), 'user');
      engine.getField('f_input');
      engine.getFormState();
      // The pass really re-ran the one rule it reaches, so the rebuilt body above is not a
      // cached one that skipped the assembly this case is about.
      expect(engine.lastPass().ruleEvaluations['r_input']).toBe(1);
      expect(restrictedCanonicalizations() - beforeCanonicalisations).toBe(0);
      // The counted budget beside the interactive workload says a pass canonicalises nothing
      // because the seal is asked for separately. This is the other half of that claim: the
      // pass seals nothing either, and the seal's owned entry would not reach the counted hook.
      expect(sealsPerformed() - beforeSeals).toBe(0);
    }

    const beforeSeal = sealsPerformed();
    const report = engine.report();
    expect(report.diagnostics).toHaveLength(98);
    expect(sealsPerformed() - beforeSeal).toBe(1);
    // Asking again for the same committed body is a cache hit, not a second seal.
    const again = engine.report();
    expect(again).toBe(report);
    expect(sealsPerformed() - beforeSeal).toBe(1);
  });

  it('seals a stateless evaluation exactly once', () => {
    const { fields, rules } = fieldsAndRules(2);
    const compiled: CompiledSchema = {
      schemaId: 'diagnostics_stateless',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules,
    };
    evaluate(compiled, { values: {} }, {});
    const before = sealsPerformed();
    evaluate(compiled, { values: {} }, {});
    expect(sealsPerformed() - before).toBe(1);
  });
});

describe('the facts every report states', () => {
  it('carries one access entry per considered declaration and a hash per rule', () => {
    const compiled: CompiledSchema = {
      schemaId: 'report_facts',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
      ],
      rules: [
        {
          ruleId: 'r_total',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_total',
          evaluateOn: 'client',
          expr: {
            kind: 'call',
            op: '*',
            args: [
              { kind: 'path', path: 'f_qty' },
              { kind: 'literal', domain: 'integer', value: 2 },
            ],
          },
        },
        {
          ruleId: 'r_qty',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_qty',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.qty',
          expr: {
            kind: 'compare',
            op: '>=',
            args: [
              { kind: 'path', path: 'f_qty' },
              { kind: 'literal', domain: 'integer', value: 0 },
            ],
          },
        },
      ],
    };
    const overlay = {
      accessVersion: 7,
      defaultAccess: 'read_write' as const,
      rules: [{ kind: 'exact' as const, match: 'f_qty', access: 'read_only' as const }],
    };
    const input = { values: { f_qty: 3 }, overlay };

    const report = evaluate(compiled, input, {});
    // `[ACCESS-5.1.1]`: the projection answers for every field the evaluation considered, in
    // `fieldId` order, and states the version the report was decided under.
    expect(report.accessVersion).toBe(7);
    expect(report.access).toEqual([
      { fieldId: 'f_qty', access: 'read_only' },
      { fieldId: 'f_total', access: 'read_write' },
    ]);
    // A rule's hash is the behaviour it was decided from, so an audit trail names a stable
    // value rather than the evaluation it happened to run in.
    for (const result of report.rules) expect(result.ruleHash).toMatch(/^[0-9a-f]{64}$/);
    expect(report.behaviorHash).toMatch(/^[0-9a-f]{64}$/);
    expect(report.reportHash).toMatch(/^[0-9a-f]{64}$/);

    // A second evaluation of the same record and environment states the same digest.
    expect(evaluate(compiled, input, {}).reportHash).toBe(report.reportHash);
  });
});
