import { describe, expect, it } from 'vitest';
import { compile, compileExpr } from '@azx-pbc/axiom-compiler';
import {
  AxiomError,
  artifactBehaviour,
  canonicalHash,
  evaluate,
  evaluateExpr,
  exportSubmission,
  toWireValue,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationInput,
  ExpressionDeclarations,
  Primitive,
  WireDeclaration,
} from '@azx-pbc/axiom-runtime';

/**
 * The written contract for canonical form, artifact hashing and the submission projection
 * (`spec/semantics/canonical-v1.md`), and for the evaluation environment and input states
 * (`spec/semantics/context-v1.md`).
 *
 * Each case names the clause it proves, so a citation in a comment is backed by an expectation
 * over the public door rather than a restatement of an implementation detail.
 */

function compiledSchema(document: unknown): CompiledSchema {
  const result = compile(JSON.stringify(document));
  if (!result.ok) {
    throw new Error(
      `the fixture did not compile: ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}`)
        .join(', ')}`,
    );
  }
  return result.schema;
}

function refusalOf(read: () => unknown): AxiomError {
  try {
    read();
  } catch (error) {
    if (error instanceof AxiomError) return error;
    throw error;
  }
  throw new Error('the call accepted a value the contract refuses');
}

function expressionDeclarations(
  roots: readonly { readonly path: string; readonly primitive: Primitive }[],
): ExpressionDeclarations {
  return {
    fields: [
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      { fieldId: 'f_hidden', primitive: 'string', control: 'text' },
    ],
    context: {
      roots: roots.map((root) => ({ path: root.path, primitive: root.primitive })),
    },
    schemaVersion: 7,
  };
}

describe('canonical clauses', () => {
  it('[CANON-3.1.1] ruleHash is the SHA-256 of the rule’s canonical form', () => {
    // The fixture carries no presentation member, so the rule as compiled is the canonical form
    // the hash is taken over. `testCases` is the one presentation member a rule can state and
    // this rule states none.
    const schema = compiledSchema({
      schemaId: 'canon_rule_hash',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      messages: { 'validate.note': { en: 'Say something' } },
      rules: [
        {
          ruleId: 'r_note',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_note',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.note',
          expr: 'f_note != ""',
        },
      ],
    });
    const rule = schema.rules?.[0];
    if (rule === undefined) throw new Error('the fixture declares no rule');
    const behaviour = artifactBehaviour(schema);
    expect(behaviour.rules.find((entry) => entry.ruleId === 'r_note')?.ruleHash).toBe(
      canonicalHash(rule),
    );
  });

  it('[CANON-6.1.2] sessionWrites is what unlocks a write_only target in the projection', () => {
    // The stored value is present in the record either way; only the allowlist changes the
    // answer, so an implementation that exported the value whenever it happened to hold it
    // fails this case.
    const schema = compiledSchema({
      schemaId: 'canon_session_writes',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_lines',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row' },
          fields: [
            { fieldId: 'f_row', primitive: 'string', control: 'text' },
            { fieldId: 'f_token', primitive: 'string', control: 'text' },
          ],
        },
      ],
      rules: [],
    });
    const access = [
      { fieldId: 'f_note', access: 'write_only' },
      { fieldId: 'f_lines', access: 'read_write' },
      { fieldId: 'f_token', access: 'write_only' },
    ] as const;
    const values = {
      f_note: 'typed-this-session',
      f_lines: [
        { f_row: 'a', f_token: 'token-a' },
        { f_row: 'b', f_token: 'token-b' },
      ],
    };
    const without: EvaluationInput = { values, access };
    expect(exportSubmission(schema, without)).toEqual({
      f_lines: [{ f_row: 'a' }, { f_row: 'b' }],
    });

    const withNote: EvaluationInput = {
      values,
      access,
      sessionWrites: [{ fieldId: 'f_note' }],
    };
    expect(exportSubmission(schema, withNote)).toEqual({
      f_note: 'typed-this-session',
      f_lines: [{ f_row: 'a' }, { f_row: 'b' }],
    });
  });

  it('[CANON-6.1.3] a row-scoped allowlist entry unlocks that row only', () => {
    const schema = compiledSchema({
      schemaId: 'canon_row_writes',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_lines',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row' },
          fields: [
            { fieldId: 'f_row', primitive: 'string', control: 'text' },
            { fieldId: 'f_token', primitive: 'string', control: 'text' },
          ],
        },
      ],
      rules: [],
    });
    const input: EvaluationInput = {
      values: {
        f_lines: [
          { f_row: 'a', f_token: 'token-a' },
          { f_row: 'b', f_token: 'token-b' },
        ],
      },
      access: [
        { fieldId: 'f_lines', access: 'read_write' },
        { fieldId: 'f_token', access: 'write_only' },
      ],
      sessionWrites: [{ fieldId: 'f_token', rowKey: 'a' }],
    };
    // A hydrated `write_only` value is omitted; the one row this session wrote travels.
    expect(exportSubmission(schema, input)).toEqual({
      f_lines: [{ f_row: 'a', f_token: 'token-a' }, { f_row: 'b' }],
    });
  });

  it('[CANON-6.1.4] a value whose shape disagrees with its declaration is refused, not passed through', () => {
    const schema = compiledSchema({
      schemaId: 'canon_shape',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      rules: [],
    });
    const refusal = refusalOf(() =>
      exportSubmission(schema, {
        values: { f_note: 7 },
        access: [{ fieldId: 'f_note', access: 'read_write' }],
      }),
    );
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('$.values.f_note');
    expect(refusal.message).toContain('string value must be text');
  });

  it('[CANON-2.1.1] a non-canonical decimal spelling is refused, never repaired', () => {
    const declaration: WireDeclaration = { primitive: 'decimal' };
    const refusal = refusalOf(() => toWireValue('1.50', '$.values.f_amount', declaration));
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('$.values.f_amount');
    expect(refusal.message).toContain('not canonical decimal text');
    // The canonical spelling is the one accepted, so the refusal is about the spelling and
    // not a general refusal of decimals.
    expect(toWireValue('1.5', '$.values.f_amount', declaration)).toBe('1.5');
  });

  it('[CANON-2.1.2] an instant has exactly three fractional digits and a trailing Z', () => {
    const declaration: WireDeclaration = { primitive: 'instant' };
    expect(toWireValue('2026-01-01T00:00:00.000Z', '$.at', declaration)).toBe(
      '2026-01-01T00:00:00.000Z',
    );
    const refusal = refusalOf(() => toWireValue('2026-01-01T00:00:00Z', '$.at', declaration));
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.message).toContain('YYYY-MM-DDTHH:mm:ss.sssZ');
  });

  it('[CANON-2.1.3] a date is YYYY-MM-DD with no time and no zone', () => {
    const declaration: WireDeclaration = { primitive: 'date' };
    expect(toWireValue('2026-02-28', '$.day', declaration)).toBe('2026-02-28');
    expect(() => toWireValue('2026-2-28', '$.day', declaration)).toThrow(/plain date/);
    expect(() => toWireValue('2026-02-28T00:00:00Z', '$.day', declaration)).toThrow(/plain date/);
  });

  it('[CANON-2.1.4] money hashes as minor, currency and scale, and scale is part of the value', () => {
    const twoPlaces = { minor: '1050', currency: 'AUD', scale: 2 } as const;
    const threePlaces = { minor: '1050', currency: 'AUD', scale: 3 } as const;
    expect(canonicalHash(twoPlaces)).toBe(
      canonicalHash({ scale: 2, currency: 'AUD', minor: '1050' }),
    );
    expect(canonicalHash(twoPlaces)).not.toBe(canonicalHash(threePlaces));
  });
});

describe('context clauses', () => {
  it('[CTX-1.1.1] one evaluation reads the record, the supplied context and the environment', () => {
    const schema = compiledSchema({
      schemaId: 'ctx_three_inputs',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
        { fieldId: 'f_day', primitive: 'date', control: 'date' },
      ],
      context: { roots: [{ path: 'region', primitive: 'string' }] },
      messages: { m_ok: { en: 'ok' } },
      rules: [
        {
          ruleId: 'r_record',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_flag',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm_ok',
          expr: 'f_flag',
        },
        {
          ruleId: 'r_context',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm_ok',
          expr: 'context.region == "north"',
        },
        {
          ruleId: 'r_environment',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm_ok',
          expr: 'context.record_date == f_day',
        },
      ],
    });
    const report = evaluate(
      schema,
      { values: { f_flag: true, f_day: '2026-06-01' }, context: { region: 'north' } },
      { recordDate: '2026-06-01' },
    );
    expect(report.rules.map((rule) => rule.status)).toEqual(['PASS', 'PASS', 'PASS']);
  });

  it('[CTX-1.2.2] a context path must be declared before use, and a reserved root cannot be declared', () => {
    const compiled = compileExpr('context.undeclared == "x"', {
      fields: [],
      context: { roots: [{ path: 'declared', primitive: 'string' }] },
    });
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics[0]?.code).toBe('UNKNOWN_IDENTIFIER');
    expect(compiled.diagnostics[0]?.detail).toContain('context.undeclared');

    const reserved = compile(
      JSON.stringify({
        schemaId: 'ctx_reserved',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
        context: { roots: [{ path: 'record_date', primitive: 'date' }] },
        rules: [],
      }),
    );
    expect(reserved.ok).toBe(false);
    if (reserved.ok) return;
    expect(reserved.diagnostics[0]?.code).toBe('SCHEMA_INVALID');
    expect(reserved.diagnostics[0]?.path).toBe('$.context.roots[0]');
  });

  it('[CTX-2.1.2] a rule cannot declare a compute target that resolves into context', () => {
    const result = compile(
      JSON.stringify({
        schemaId: 'ctx_compute_target',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
        context: { roots: [{ path: 'region', primitive: 'string' }] },
        messages: {},
        rules: [
          {
            ruleId: 'r_compute',
            kind: 'compute',
            scope: 'record',
            fieldId: 'context.region',
            evaluateOn: 'client',
            expr: '"north"',
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('SCHEMA_INVALID');
    expect(result.diagnostics[0]?.path).toBe('$.rules[0].fieldId');
  });

  it('[CTX-2.1.6] a root that declares no nullability is required', () => {
    const declarations = expressionDeclarations([{ path: 'maybe', primitive: 'string' }]);
    const present = compileExpr('present(context.maybe)', declarations);
    const absent = compileExpr('absent(context.maybe)', declarations);
    if (!present.ok || !absent.ok) throw new Error('the guard did not compile');
    expect(evaluateExpr(present.expression, { values: {} }, {})).toMatchObject({
      kind: 'outcome',
      outcome: 'FAIL',
    });
    expect(evaluateExpr(absent.expression, { values: {} }, {})).toMatchObject({
      kind: 'outcome',
      outcome: 'FAIL',
    });
  });

  it('[CTX-3.1.4] a redacted value is indistinguishable from a value the device does not hold', () => {
    const declarations = expressionDeclarations([]);
    const input: EvaluationInput = {
      values: { f_note: 'server-only' },
      redacted: [{ fieldId: 'f_note' }],
    };
    for (const source of ['present(f_note)', 'absent(f_note)']) {
      const compiled = compileExpr(source, declarations);
      if (!compiled.ok) throw new Error(`\`${source}\` did not compile`);
      // Neither presence answer reveals whether the value exists: both are false.
      expect(evaluateExpr(compiled.expression, input, {}), source).toMatchObject({
        kind: 'outcome',
        outcome: 'FAIL',
      });
    }
    const read = compileExpr('f_note', declarations);
    if (!read.ok) throw new Error('the read did not compile');
    expect(evaluateExpr(read.expression, input, {})).toMatchObject({
      kind: 'outcome',
      outcome: 'DEFERRED',
    });
  });

  it('[CTX-3.1.6] a context value outside its declaration is refused with ENGINE_ERROR naming the root', () => {
    const declarations = expressionDeclarations([{ path: 'amount', primitive: 'decimal' }]);
    const compiled = compileExpr('context.amount', declarations);
    if (!compiled.ok) throw new Error('the guard did not compile');
    // The reader refuses the value as a failed expression rather than repairing it: a JSON
    // number is never a decimal wire value, so the evaluation stops with ENGINE_ERROR.
    const failed = evaluateExpr(compiled.expression, { values: {}, context: { amount: 1.5 } }, {});
    expect(failed.kind).toBe('failed');
    if (failed.kind !== 'failed') return;
    expect(failed.diagnostic.code).toBe('ENGINE_ERROR');
    expect(failed.diagnostic.params?.['path']).toBe('context.amount');

    const dated = expressionDeclarations([{ path: 'when', primitive: 'date' }]);
    const dateGuard = compileExpr('context.when', dated);
    if (!dateGuard.ok) throw new Error('the guard did not compile');
    const dateFailed = evaluateExpr(
      dateGuard.expression,
      { values: {}, context: { when: '2026-02-30' } },
      {},
    );
    expect(dateFailed.kind).toBe('failed');
    if (dateFailed.kind !== 'failed') return;
    expect(dateFailed.diagnostic.code).toBe('ENGINE_ERROR');
    expect(dateFailed.diagnostic.params?.['path']).toBe('context.when');
  });

  it('[CTX-4.1.1] context.record_date is the host-supplied date, and answers UNKNOWN when none is supplied', () => {
    const declarations = expressionDeclarations([]);
    const compiled = compileExpr('context.record_date', declarations);
    if (!compiled.ok) throw new Error('the guard did not compile');
    expect(evaluateExpr(compiled.expression, { values: {} }, { recordDate: '2026-06-01' })).toEqual(
      {
        kind: 'value',
        value: '2026-06-01',
        diagnostics: [],
      },
    );
    expect(evaluateExpr(compiled.expression, { values: {} }, {})).toMatchObject({
      kind: 'outcome',
      outcome: 'UNKNOWN',
    });
  });
});

describe('access clauses', () => {
  it('[ACCESS-3.1.1] presence is metadata: a stored write_only value is present while its value is denied', () => {
    const declarations: ExpressionDeclarations = {
      fields: [{ fieldId: 'f_secret', primitive: 'string', control: 'text' }],
    };
    const input: EvaluationInput = {
      values: { f_secret: 'server-only' },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_only',
        rules: [{ kind: 'exact', match: 'f_secret', access: 'write_only' }],
      },
    };
    const present = compileExpr('present(f_secret)', declarations);
    const absent = compileExpr('absent(f_secret)', declarations);
    const read = compileExpr('f_secret', declarations);
    if (!present.ok || !absent.ok || !read.ok) throw new Error('a guard did not compile');

    // Presence answers true without reading the value, and a rule cannot conclude "nothing
    // recorded" from the access decision.
    expect(evaluateExpr(present.expression, input, {})).toMatchObject({
      kind: 'outcome',
      outcome: 'PASS',
    });
    expect(evaluateExpr(absent.expression, input, {})).toMatchObject({
      kind: 'outcome',
      outcome: 'FAIL',
    });
    const denied = evaluateExpr(read.expression, input, {});
    expect(denied.kind === 'outcome' ? denied.outcome : denied.kind).toBe('UNKNOWN');
    expect(denied.diagnostics.map((diagnostic) => diagnostic.code)).toContain('ACCESS_DENIED');

    // The value is readable only once this session wrote it.
    expect(
      evaluateExpr(read.expression, { ...input, sessionWrites: [{ fieldId: 'f_secret' }] }, {}),
    ).toEqual({ kind: 'value', value: 'server-only', diagnostics: [] });
  });

  it('[ACCESS-3.1.2] a session write over a redaction reads the device’s value', () => {
    const declarations: ExpressionDeclarations = {
      fields: [{ fieldId: 'f_secret', primitive: 'string', control: 'text' }],
    };
    const read = compileExpr('f_secret', declarations);
    if (!read.ok) throw new Error('the read did not compile');
    expect(
      evaluateExpr(
        read.expression,
        {
          values: { f_secret: 'mine' },
          redacted: [{ fieldId: 'f_secret' }],
          sessionWrites: [{ fieldId: 'f_secret' }],
        },
        {},
      ),
    ).toEqual({ kind: 'value', value: 'mine', diagnostics: [] });
  });
});
