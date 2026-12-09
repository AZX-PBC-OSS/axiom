import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  DEFERRED,
  evaluate,
  isUndetermined,
  liftOutcome,
  UNKNOWN,
} from '@azx-pbc/axiom-runtime';
import { evaluateExample, parseExampleExpression } from '@azx-pbc/axiom-runtime/docs';
import type { CompiledRule, CompiledSchema, ExprNode } from '@azx-pbc/axiom-runtime';
import type { ExampleNode } from '@azx-pbc/axiom-runtime/docs';

const call = (op: 'sum' | 'money_from_minor', args: readonly ExampleNode[]): ExampleNode => ({
  kind: 'call',
  op,
  args,
});

/** A branch that raises if it is ever evaluated, used to prove laziness. */
const boom = (): ExampleNode => ({
  kind: 'call',
  op: 'round',
  args: [{ kind: 'literal', domain: 'integer', value: 1 }],
});

const list = (items: readonly ExampleNode[]): ExampleNode => ({ kind: 'list', items });

describe('documentation example expressions', () => {
  it('dispatches a built-in through the runtime implementation', () => {
    expect(evaluateExample(call('sum', [list([])]))).toBe('0');
    expect(
      evaluateExample(call('sum', [list([{ kind: 'literal', domain: 'decimal', value: '10' }])])),
    ).toBe('10');
    expect(
      evaluateExample(
        call('money_from_minor', [
          { kind: 'literal', domain: 'decimal', value: '12.5' },
          { kind: 'literal', domain: 'string', value: 'AUD' },
          { kind: 'literal', domain: 'integer', value: 2 },
          { kind: 'literal', domain: 'string', value: 'half_up' },
        ]),
      ),
    ).toEqual({ minor: '13', currency: 'AUD', scale: 2 });
  });

  it('carries the two undetermined sentinels as inputs', () => {
    expect(evaluateExample({ kind: 'sentinel', sentinel: 'UNKNOWN' })).toBe(UNKNOWN);
    expect(evaluateExample({ kind: 'sentinel', sentinel: 'DEFERRED' })).toBe(DEFERRED);
    expect(evaluateExample(call('sum', [{ kind: 'sentinel', sentinel: 'UNKNOWN' }]))).toBe(UNKNOWN);
  });

  it('evaluates only the selected if branch', () => {
    const node: ExampleNode = {
      kind: 'if',
      args: [
        { kind: 'literal', domain: 'boolean', value: false },
        boom(),
        { kind: 'literal', domain: 'string', value: 'skipped it' },
      ],
    };
    expect(evaluateExample(node)).toBe('skipped it');
  });

  it('propagates an undetermined condition without choosing a branch', () => {
    const node: ExampleNode = {
      kind: 'if',
      args: [{ kind: 'sentinel', sentinel: 'UNKNOWN' }, boom(), boom()],
    };
    expect(evaluateExample(node)).toBe(UNKNOWN);
  });

  it('applies the outcome lattice to the connectives', () => {
    const undetermined: ExampleNode = { kind: 'sentinel', sentinel: 'UNKNOWN' };
    const deferred: ExampleNode = { kind: 'sentinel', sentinel: 'DEFERRED' };
    const bool = (value: boolean): ExampleNode => ({
      kind: 'literal',
      domain: 'boolean',
      value,
    });

    // FAIL dominates `and`, so a decided false does not become UNKNOWN.
    expect(evaluateExample({ kind: 'and', args: [bool(false), undetermined] })).toBe(false);
    // PASS dominates `or`, so a decided true does not become DEFERRED.
    expect(evaluateExample({ kind: 'or', args: [bool(true), deferred] })).toBe(true);
    // Only a decided outcome flips.
    expect(evaluateExample({ kind: 'not', args: [bool(true)] })).toBe(false);
    expect(evaluateExample({ kind: 'not', args: [deferred] })).toBe(DEFERRED);
  });

  it('coalesces only null, never an undetermined value', () => {
    const zero: ExampleNode = { kind: 'literal', domain: 'integer', value: 0 };
    expect(
      evaluateExample({
        kind: 'coalesce',
        args: [{ kind: 'literal', domain: 'null', value: null }, zero],
      }),
    ).toBe(0);
    expect(
      evaluateExample({
        kind: 'coalesce',
        args: [{ kind: 'sentinel', sentinel: 'UNKNOWN' }, zero],
      }),
    ).toBe(UNKNOWN);
  });

  it('refuses a non-boolean connective operand and a wrong arity', () => {
    const failure = (node: ExampleNode): unknown => {
      try {
        evaluateExample(node);
        return undefined;
      } catch (error) {
        return error;
      }
    };

    const operand = failure({
      kind: 'and',
      args: [{ kind: 'literal', domain: 'string', value: 'text' }],
    });
    expect(operand).toBeInstanceOf(AxiomError);
    expect((operand as AxiomError).code).toBe('ENGINE_ERROR');

    const arity = failure({
      kind: 'if',
      args: [{ kind: 'literal', domain: 'boolean', value: true }],
    });
    expect(arity).toBeInstanceOf(AxiomError);
    expect((arity as AxiomError).message).toMatch(/three operands/);
  });
});

/**
 * The two evaluators share their connective, conditional and coalesce semantics: the
 * rule evaluator in `eval/evaluate.ts` drives records, and `evaluateExample` drives the
 * documentation corpus. Each case below is the same expression written once as an
 * example (where a sentinel is a literal) and once as compiled AST (where a sentinel is
 * an absent or redacted read), so a change to either dispatch that the other does not
 * follow shows up here rather than in a doc example nobody re-reads.
 */
describe('example and rule evaluation agree on the shared constructs', () => {
  const absentPath: ExprNode = { kind: 'path', path: 'f_absent' };
  const deferredPath: ExprNode = { kind: 'path', path: 'f_deferred' };
  const unknownNode: ExampleNode = { kind: 'sentinel', sentinel: 'UNKNOWN' };
  const deferredNode: ExampleNode = { kind: 'sentinel', sentinel: 'DEFERRED' };

  const compiledSchema: CompiledSchema = {
    schemaId: 'example_parity',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_absent', primitive: 'boolean', control: 'checkbox' },
      { fieldId: 'f_deferred', primitive: 'boolean', control: 'checkbox' },
    ],
    rules: [],
  };

  const input = { values: {}, redacted: [{ fieldId: 'f_deferred' }] } as const;

  const asCompiled = (node: ExampleNode): ExprNode => {
    switch (node.kind) {
      case 'literal':
        return { kind: 'literal', domain: node.domain, value: node.value };
      case 'sentinel':
        return node.sentinel === 'UNKNOWN' ? absentPath : deferredPath;
      case 'list':
        return { kind: 'list', items: node.items.map(asCompiled) };
      case 'call':
        return { kind: 'call', op: node.op, args: node.args.map(asCompiled) };
      case 'arithmetic':
        return { kind: 'call', op: node.op, args: node.args.map(asCompiled) };
      case 'compare': {
        const [left, right] = node.args;
        if (left === undefined || right === undefined) {
          throw new Error('compare requires exactly two operands');
        }
        return { kind: 'compare', op: node.op, args: [asCompiled(left), asCompiled(right)] };
      }
      case 'and':
        return { kind: 'and', args: node.args.map(asCompiled) };
      case 'or':
        return { kind: 'or', args: node.args.map(asCompiled) };
      case 'not': {
        const [operand] = node.args;
        if (operand === undefined) throw new Error('not requires exactly one operand');
        return { kind: 'not', args: [asCompiled(operand)] };
      }
      case 'if': {
        const [condition, thenNode, elseNode] = node.args;
        if (condition === undefined || thenNode === undefined || elseNode === undefined) {
          throw new Error('if requires exactly three operands');
        }
        return {
          kind: 'if',
          args: [asCompiled(condition), asCompiled(thenNode), asCompiled(elseNode)],
        };
      }
      case 'coalesce':
        return { kind: 'coalesce', args: node.args.map(asCompiled) };
    }
  };

  const ruleFor = (expr: ExprNode): CompiledRule => ({
    ruleId: 'r_parity',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_absent',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.parity',
    expr,
  });

  const scenarios: readonly ExampleNode[] = [
    { kind: 'and', args: [{ kind: 'literal', domain: 'boolean', value: false }, unknownNode] },
    { kind: 'and', args: [{ kind: 'literal', domain: 'boolean', value: true }, unknownNode] },
    { kind: 'or', args: [{ kind: 'literal', domain: 'boolean', value: true }, deferredNode] },
    { kind: 'or', args: [{ kind: 'literal', domain: 'boolean', value: false }, deferredNode] },
    { kind: 'not', args: [unknownNode] },
    {
      kind: 'if',
      args: [
        unknownNode,
        { kind: 'literal', domain: 'boolean', value: true },
        { kind: 'literal', domain: 'boolean', value: false },
      ],
    },
    {
      kind: 'if',
      args: [
        { kind: 'literal', domain: 'boolean', value: false },
        boom(),
        { kind: 'literal', domain: 'boolean', value: false },
      ],
    },
    { kind: 'coalesce', args: [deferredNode, { kind: 'literal', domain: 'boolean', value: true }] },
  ];

  it.each(scenarios.map((program) => [JSON.stringify(program), program] as const))(
    'gives both evaluators one outcome for %s',
    (_label, program) => {
      const report = evaluate(
        { ...compiledSchema, rules: [ruleFor(asCompiled(program))] },
        input,
        {},
      );
      const example = evaluateExample(program);
      if (typeof example !== 'boolean' && !isUndetermined(example)) {
        throw new Error('the scenario must produce an outcome, not a value');
      }
      expect(report.rules[0]?.status).toBe(liftOutcome(example));
    },
  );
});

describe('documented examples carry the domains the language declares', () => {
  it('refuses a text operand where the signature requires a date', () => {
    expect(() =>
      evaluateExample(parseExampleExpression('days_between("2026-01-01", "2026-03-01")')),
    ).toThrow(/date/);
  });

  it('refuses a text element where the signature requires a decimal', () => {
    expect(() => evaluateExample(parseExampleExpression('sum(["1.5"])'))).toThrow(/decimal/);
  });
});

describe('the operator ladder a documented example may write', () => {
  it.each([
    ['-7 // 2', -4],
    ['-7 % 2', 1],
    ['7 % -2', -1],
    ['7 / 2', '3.5'],
    ['2 ** 10', 1024],
    ['2 ^ 3', 8],
    ['1 + 2 * 3', '7'],
    ['(1 + 2) * 3', '9'],
    ['1 < 3 <= 5', true],
    ['1 < 3 < 2', false],
    ['"a" in "cat"', true],
    ['true ? 1 : 2', 1],
    ['false ? 1 : 2', 2],
    ['not false', true],
    ['!false', true],
    ['1 = 1', true],
    ['1 <> 2', true],
  ])('%s evaluates to %s', (expr, expected) => {
    expect(evaluateExample(parseExampleExpression(expr))).toEqual(expected);
  });

  it('refuses a chained membership rather than guessing a conjunction', () => {
    expect(() => parseExampleExpression('1 in [1] in [true]')).toThrow(/does not chain/);
  });

  it('refuses a non-text left operand on the text membership arm', () => {
    let refusal: unknown;
    try {
      evaluateExample(parseExampleExpression('1 in "cat"'));
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(AxiomError);
    if (!(refusal instanceof AxiomError)) throw new Error('expected an AxiomError refusal');
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.message).toMatch(/text on its left/);
  });

  it('runs the shared arithmetic, so a zero divisor is the language error', () => {
    expect(() => evaluateExample(parseExampleExpression('round(1 / 0, 2)'))).toThrow(/zero/);
  });
});
