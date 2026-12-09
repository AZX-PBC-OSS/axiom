import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  evaluate,
  evaluateExpr,
  evaluateSubmission,
  inspectDeps,
  toEvaluationContext,
} from '@azx-pbc/axiom-runtime';
import type { CompiledExpression, CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The context record's shape, at the boundary.
 *
 * A declared root is supplied under its whole path — the path without the `context.` prefix — as
 * one key of the context record. A host that nests it under the first segment (`{ policy: {
 * exposure_cap: 5000000 } }` for `policy.exposure_cap`) supplies nothing the reader looks up, so
 * a required root reads `UNKNOWN` and every rule and gate that depended on it folds `UNKNOWN`
 * with no cause. That is the same answer as a root no connector has supplied yet, and the two
 * must be distinguishable: the wrong shape is now a refusal naming the key, while an absent
 * declared root keeps the definite `UNKNOWN` answer `CTX-2.1.4` defines.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'context_shape_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [{ fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' }],
  context: {
    roots: [
      { path: 'policy.exposure_cap', primitive: 'integer' },
      { path: 'applicant', primitive: 'record', nullability: 'optional' },
    ],
  },
  rules: [
    {
      ruleId: 'r_cap',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.cap',
      expr: {
        kind: 'compare',
        op: '>',
        args: [
          { kind: 'path', path: 'context.policy.exposure_cap' },
          { kind: 'literal', domain: 'integer', value: 0 },
        ],
      },
    },
  ],
};

const FLAT = { 'policy.exposure_cap': 5 } as const;

function thrown(read: () => unknown): AxiomError {
  try {
    read();
  } catch (error) {
    if (error instanceof AxiomError) return error;
    throw error;
  }
  throw new Error('the call accepted a context record it must refuse');
}

describe('a declared context root is keyed by its whole path', () => {
  it('reads a root supplied under the key the artifact declares', () => {
    const report = evaluate(SCHEMA, { values: { f_flag: true }, context: FLAT }, {});
    expect(report.status).toBe('PASS');
    expect(report.rules.map((rule) => rule.status)).toEqual(['PASS']);
  });

  it('refuses a root nested under its first segment, naming the key and the declared path', () => {
    const error = thrown(() =>
      evaluate(
        SCHEMA,
        { values: { f_flag: true }, context: { policy: { exposure_cap: 5_000_000 } } },
        {},
      ),
    );
    expect(error.code).toBe('ENGINE_ERROR');
    expect(error.path).toBe('$.context.policy');
    expect(error.message).toContain('the artifact declares `policy.exposure_cap`');
    expect(error.message).toContain('"policy.exposure_cap" as a key');
    expect(error.message).toContain('rather than nesting `policy`');
  });

  it('names an undeclared key that is not a prefix of a declared root', () => {
    const error = thrown(() =>
      evaluate(SCHEMA, { values: { f_flag: true }, context: { vetting: 'approved' } }, {}),
    );
    expect(error.path).toBe('$.context.vetting');
    expect(error.message).toContain('declares no context root `vetting`');
  });

  it('keeps a declared record root’s own nested value legal', () => {
    // The whole-path rule closes the *keys* of the context record; the value under a declared
    // `record` root is the record's own shape, and nesting inside it is the value, not a key.
    expect(toEvaluationContext(SCHEMA, { applicant: { name: 'Aroha' } })).toEqual({
      applicant: { name: 'Aroha' },
    });
  });

  it('refuses a reserved root, which the environment supplies', () => {
    const error = thrown(() =>
      evaluate(SCHEMA, { values: { f_flag: true }, context: { record_date: '2026-06-01' } }, {}),
    );
    expect(error.path).toBe('$.context.record_date');
    expect(error.message).toContain('supplied by the environment');
  });

  it('refuses a context that is not a record, and leaves an omitted one undefined', () => {
    expect(toEvaluationContext(SCHEMA, undefined)).toBeUndefined();
    const error = thrown(() => toEvaluationContext(SCHEMA, []));
    expect(error.path).toBe('$.context');
    expect(error.message).toContain('context must be an object');
  });

  it('keeps an absent declared root a definite UNKNOWN, not a refusal', () => {
    // `CTX-2.1.4`: a required root the host has not supplied reads UNKNOWN, and the report names
    // the rule that depended on it. A connector may answer later, so refusing this would break
    // incremental hydration; the boundary now separates it from a wrong shape instead.
    const report = evaluate(SCHEMA, { values: { f_flag: true } }, {});
    expect(report.status).toBe('UNKNOWN');
    expect(report.rules.map((rule) => rule.status)).toEqual(['UNKNOWN']);

    // The other half of the definite answer: the dependency inspection names the root the rule
    // reads, so an operator holding an UNKNOWN can name the connector that has not answered.
    const inspected = inspectDeps(SCHEMA);
    expect(inspected.ok).toBe(true);
    if (!inspected.ok) return;
    const rule = inspected.report.rules.find((entry) => entry.ruleId === 'r_cap');
    expect(rule?.contextReads).toEqual(['context.policy.exposure_cap']);
  });
});

describe('the submission door reports the context shape as data', () => {
  it('refuses a nested root from the host authority, at the key that is not declared', () => {
    const outcome = evaluateSubmission(
      SCHEMA,
      { values: { f_flag: true } },
      {},
      {
        context: { policy: { exposure_cap: 5_000_000 } },
      },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.code).toBe('ENGINE_ERROR');
    expect(outcome.refusal.path).toBe('authority.context.policy');
    expect(outcome.refusal.detail).toContain('`policy.exposure_cap`');
  });

  it('hands a flat authority context to the evaluation, key for key', () => {
    const outcome = evaluateSubmission(
      SCHEMA,
      { values: { f_flag: true } },
      {},
      {
        context: FLAT,
      },
    );
    expect(outcome.outcome).toBe('evaluated');
    if (outcome.outcome === 'refused') return;
    expect(outcome.input.context).toEqual(FLAT);
    expect(outcome.report.status).toBe('PASS');
  });

  it('answers an absent root as UNKNOWN rather than a refusal', () => {
    const outcome = evaluateSubmission(SCHEMA, { values: { f_flag: true } });
    expect(outcome.outcome).toBe('evaluated');
    if (outcome.outcome === 'refused') return;
    expect(outcome.input.context).toBeUndefined();
    expect(outcome.report.status).toBe('UNKNOWN');
  });

  it('refuses a reserved root from the authority as data', () => {
    const outcome = evaluateSubmission(
      SCHEMA,
      { values: { f_flag: true } },
      {},
      {
        context: { record_date: '2026-06-01' },
      },
    );
    expect(outcome.outcome).toBe('refused');
    if (outcome.outcome === 'evaluated') return;
    expect(outcome.refusal.path).toBe('authority.context.record_date');
  });
});

/** The same declared root as a standalone guard's declaration set. */
const GUARD: CompiledExpression = {
  exprVersion: 1,
  expr: {
    kind: 'compare',
    op: '>',
    args: [
      { kind: 'path', path: 'context.policy.exposure_cap' },
      { kind: 'literal', domain: 'integer', value: 0 },
    ],
  },
  declarations: {
    context: { roots: [{ path: 'policy.exposure_cap', primitive: 'integer' }] },
  },
};

describe('a standalone guard reads its context through the same door', () => {
  it('decides a flat context', () => {
    const evaluation = evaluateExpr(GUARD, { values: {}, context: FLAT });
    expect(evaluation.kind).toBe('outcome');
    if (evaluation.kind !== 'outcome') return;
    expect(evaluation.outcome).toBe('PASS');
  });

  it('folds a nested context refusal into failed with the path and detail the schema door states', () => {
    const nestedContext = { policy: { exposure_cap: 5_000_000 } };
    const fromSchema = thrown(() =>
      evaluate(SCHEMA, { values: { f_flag: true }, context: nestedContext }, {}),
    );
    const fromGuard = evaluateExpr(GUARD, { values: {}, context: nestedContext });
    expect(fromGuard.kind).toBe('failed');
    if (fromGuard.kind !== 'failed') return;
    expect(fromGuard.outcome).toBe('UNKNOWN');
    expect(fromGuard.diagnostic.code).toBe('ENGINE_ERROR');
    expect(fromGuard.diagnostic.params?.['path']).toBe('$.context.policy');
    // One reader: the guard and `evaluate` state the same path and cause, suggestion and all.
    expect([
      fromGuard.diagnostic.params?.['path'],
      fromGuard.diagnostic.params?.['detail'],
    ]).toEqual([fromSchema.path, fromSchema.detail]);
  });

  it('keeps an absent declared root UNKNOWN, not a refusal', () => {
    const evaluation = evaluateExpr(GUARD, { values: {} });
    expect(evaluation.kind).toBe('outcome');
    if (evaluation.kind !== 'outcome') return;
    expect(evaluation.outcome).toBe('UNKNOWN');
  });
});
