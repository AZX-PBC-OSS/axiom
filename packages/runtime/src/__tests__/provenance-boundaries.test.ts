import { describe, expect, it } from 'vitest';
import {
  evaluate,
  exportSubmission,
  isRuntimeDiagnosticCode,
  UNKNOWN,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  ExprNode,
} from '@azx-pbc/axiom-runtime';

/**
 * Adversarial cases at the stateless boundary: the tier a server rule is gated on, the
 * order the submission projection applies access and validation in, presence of a value
 * this device may not read, and a message payload the engine could not evaluate.
 */

const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
const path = (name: string): ExprNode => ({ kind: 'path', path: name });

function schema(rules: readonly CompiledRule[], fields = defaultFields): CompiledSchema {
  return { schemaId: 'test_hardening', schemaVersion: 1, exprVersion: 1, fields, rules };
}

const defaultFields: readonly CompiledField[] = [
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_secret', primitive: 'string', control: 'text' },
  { fieldId: 'f_note', primitive: 'string', control: 'text' },
  {
    fieldId: 'f_record',
    primitive: 'record',
    fields: [
      { fieldId: 'f_open', primitive: 'string', control: 'text' },
      { fieldId: 'f_withheld', primitive: 'string', control: 'text' },
    ],
  },
];

describe('the tier a server rule is gated on', () => {
  const server = schema([
    {
      ruleId: 'r_server',
      kind: 'validate',
      scope: 'record',
      evaluateOn: 'server',
      severity: 'block',
      messageKey: 'validate.server',
      expr: {
        kind: 'compare',
        op: '==',
        args: [path('f_secret'), { kind: 'literal', domain: 'string', value: 'x' }],
      },
    },
  ]);

  it.each([undefined, 'client', 'device', 'Client', ''])(
    'defers a server rule when the tier is %s',
    (tier) => {
      // a device never silently enforces a rule it does not hold, and a
      // tier this version does not know is a device. The expression reads a value, so a
      // rule that ran would be visible as a result rather than a deferred notice.
      const env = tier === undefined ? {} : { tier: tier as 'client' | 'server' };
      const report = evaluate(server, { values: { f_secret: 'x' } }, env);
      expect(report.rules[0]?.status).toBe('DEFERRED');
      expect(report.diagnostics.map((entry) => entry.code)).toEqual(['DEFERRED_SERVER_CHECK']);
    },
  );

  it('evaluates the rule on the server tier, reading its expression only there', () => {
    const report = evaluate(server, { values: { f_secret: 'x' } }, { tier: 'server' });
    expect(report.rules[0]?.status).toBe('PASS');
    expect(report.diagnostics).toEqual([]);
  });
});

describe('the submission projection', () => {
  it('omits a withheld record member without validating its payload', () => {
    // a member the projection may not export is decided before its value
    // is touched, so a malformed withheld value can neither abort the export nor reach a
    // diagnostic. `1.5` is a JSON float, which no string member may carry.
    const input: EvaluationInput = {
      values: { f_record: { f_open: 'kept', f_withheld: 1.5 } },
      access: [{ fieldId: 'f_withheld', access: 'write_only' }],
    };
    expect(exportSubmission(schema([]), input)).toEqual({
      f_record: { f_open: 'kept' },
    });
  });

  it('withholds a container with a hidden row without validating any row', () => {
    const items = schema(
      [],
      [
        {
          fieldId: 'f_items',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_code' },
          fields: [
            { fieldId: 'f_code', primitive: 'string', control: 'text' },
            { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
          ],
        },
      ],
    );
    const input: EvaluationInput = {
      values: {
        f_items: [
          { f_code: 'a', f_amount: '1.5' },
          { f_code: 'b', f_amount: 1.5 },
        ],
      },
      access: [{ fieldId: 'f_items', rowKey: 'b', access: 'hidden' }],
    };
    // fails the container closed when one of its rows is hidden, so no row
    // travels — and row b's float, which no decimal member may carry, was never validated.
    expect(exportSubmission(items, input)).toEqual({});
  });

  it('still refuses an undeclared member by name', () => {
    // Dropping it would hide invalid input, and reading it would validate what must never
    // leave; naming it is the only answer that does neither.
    const input: EvaluationInput = {
      values: { f_record: { f_open: 'kept', f_surprise: 'x' } },
    };
    expect(() => exportSubmission(schema([]), input)).toThrow(/undeclared member/);
  });
});

describe('presence of a value the device may not read', () => {
  it.each(['masked', 'hidden'] as const)(
    'reports a %s field as present and not absent',
    (access) => {
      // presence is metadata, so a rule cannot conclude "nothing recorded"
      // from an access decision.
      const rule: CompiledRule = {
        ruleId: 'r_presence',
        kind: 'validate',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'validate.presence',
        expr: {
          kind: 'and',
          args: [
            { kind: 'call', op: 'present', args: [path('f_secret')] },
            { kind: 'not', args: [{ kind: 'call', op: 'absent', args: [path('f_secret')] }] },
          ],
        },
      };
      const report = evaluate(
        schema([rule]),
        { values: { f_secret: 'x' }, access: [{ fieldId: 'f_secret', access }] },
        {},
      );
      expect(report.rules[0]?.status).toBe('PASS');
    },
  );

  it('reports a stored write_only value as present while the read is denied', () => {
    const rule: CompiledRule = {
      ruleId: 'r_presence',
      kind: 'validate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'validate.presence',
      expr: {
        kind: 'and',
        args: [
          { kind: 'call', op: 'present', args: [path('f_secret')] },
          {
            kind: 'compare',
            op: '==',
            args: [path('f_secret'), { kind: 'literal', domain: 'string', value: 'x' }],
          },
        ],
      },
    };
    const report = evaluate(
      schema([rule]),
      { values: { f_secret: 'x' }, access: [{ fieldId: 'f_secret', access: 'write_only' }] },
      {},
    );
    // The value-dependent half is denied, so the rule is undecided
    // rather than decided either way — but the presence half never said "absent".
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics.map((entry) => entry.code)).toContain('ACCESS_DENIED');
  });
});

describe('a message payload the engine cannot evaluate', () => {
  it('keeps the verdict the rule expression reached', () => {
    const rule: CompiledRule = {
      ruleId: 'r_decided',
      kind: 'validate',
      scope: 'record',
      evaluateOn: 'client',
      severity: 'block',
      messageKey: 'validate.decided',
      expr: TRUE,
      params: {
        broken: {
          kind: 'call',
          op: '//',
          args: [
            { kind: 'literal', domain: 'integer', value: 1 },
            { kind: 'literal', domain: 'integer', value: 0 },
          ],
        },
      },
    };
    const report = evaluate(schema([rule]), { values: {} }, {});
    // a parameter is message payload, not the rule's outcome, so the
    // decided verdict stands and the unrenderable payload is dropped with its cause stated.
    expect(report.rules[0]?.status).toBe('PASS');
    expect(report.rules[0]?.params).toBeUndefined();
    expect(report.diagnostics.map((entry) => entry.code)).toEqual(['ENGINE_ERROR']);
  });
});

describe('report hash identity', () => {
  const rule = (expr: ExprNode, testCases?: readonly unknown[]): CompiledRule => ({
    ruleId: 'r_check',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_flag',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.check',
    expr,
    ...(testCases === undefined ? {} : { testCases }),
  });

  it('hashes a rule by its meaning, never by its embedded vectors', () => {
    // the hash covers identity and meaning, so adding a vector to an
    // unchanged rule must not move it — otherwise every test-case edit would invalidate
    // every approved gate override.
    const plain = evaluate(schema([rule(TRUE)]), { values: {} }, {});
    const withVectors = evaluate(
      schema([rule(TRUE, [{ caseId: 'c', values: {}, expected: 'PASS' }])]),
      { values: {} },
      {},
    );
    expect(withVectors.rules[0]?.ruleHash).toBe(plain.rules[0]?.ruleHash);
    expect(withVectors.behaviorHash).toBe(plain.behaviorHash);
  });

  it('moves the rule hash when the rule means something else', () => {
    const first = evaluate(schema([rule(TRUE)]), { values: {} }, {});
    const second = evaluate(schema([rule(path('f_flag'))]), { values: { f_flag: true } }, {});
    expect(second.rules[0]?.ruleHash).not.toBe(first.rules[0]?.ruleHash);
    expect(second.behaviorHash).not.toBe(first.behaviorHash);
  });

  it('keeps the behaviour hash stable across a relabelled message', () => {
    // layout, labels and message text are excluded, so relabelling a form
    // does not invalidate approvals or cached reports.
    const first = evaluate(schema([rule(TRUE)]), { values: {} }, {});
    const relabelled: CompiledSchema = {
      ...schema([rule(TRUE)]),
      messages: { 'validate.check': { en: 'A different sentence.' } },
    };
    expect(evaluate(relabelled, { values: {} }, {}).behaviorHash).toBe(first.behaviorHash);
  });
});

describe('the runtime diagnostic vocabulary', () => {
  it.each([
    ['UNDETERMINED', true],
    ['ENGINE_ERROR', true],
    ['STALE_DATA', true],
    ['ACCESS_DENIED', true],
    ['DEFERRED_SERVER_CHECK', true],
    ['REQUIRED_UNKNOWN', true],
    ['UNKNOWN_SCHEMA_VERSION', true],
    ['TYPE_MISMATCH', false],
    ['CYCLE_DETECTED', false],
    ['TABLE_NOT_DECLARED', false],
  ] as const)('answers %s with %s', (code, expected) => {
    expect(isRuntimeDiagnosticCode(code)).toBe(expected);
  });

  it('never lets a compile-time code into the undetermined sentinel', () => {
    // A sanity check on the sentinel's own vocabulary, which the guard above keeps apart.
    expect(UNKNOWN).toEqual({ undetermined: 'UNKNOWN' });
  });
});

describe('the element domain an aggregate reads', () => {
  const concatMin = (path: string): ExprNode => ({
    kind: 'compare',
    op: '==',
    args: [
      {
        kind: 'call',
        op: '+',
        args: [
          { kind: 'call', op: 'min', args: [{ kind: 'path', path }] },
          { kind: 'literal', domain: 'string', value: '!' },
        ],
      },
      { kind: 'literal', domain: 'string', value: 'a!' },
    ],
  });

  const validate = (expr: ExprNode): CompiledRule => ({
    ruleId: 'r_min',
    kind: 'validate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.min',
    expr,
  });

  it('carries a context root’s declared item domain', () => {
    // `min(context.entries)` is a string because the root declares `items: string`; without
    // that domain the result is untyped and `+` refuses the concatenation.
    const compiled: CompiledSchema = {
      schemaId: 'context_items',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
      context: {
        roots: [
          {
            path: 'context.entries',
            primitive: 'array',
            items: { primitive: 'string' },
            nullability: 'optional',
          },
        ],
      },
      rules: [validate(concatMin('context.entries'))],
    };
    const report = evaluate(compiled, { values: {}, context: { entries: ['b', 'a'] } }, {});
    expect(report.rules[0]?.status).toBe('PASS');
    expect(report.diagnostics).toEqual([]);
  });

  it('carries a declared field’s item domain for a value the host wrote', () => {
    // The element domain comes from the declaration, so a list a compute rule or a session
    // write produced reads the same domain its authored declaration states.
    const schema: CompiledSchema = {
      schemaId: 'field_items',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_names', primitive: 'array', items: { primitive: 'string' }, control: 'tags' },
      ],
      rules: [validate(concatMin('f_names'))],
    };
    const report = evaluate(schema, { values: { f_names: ['b', 'a'] } }, {});
    expect(report.rules[0]?.status).toBe('PASS');
    expect(report.diagnostics).toEqual([]);
  });
});
