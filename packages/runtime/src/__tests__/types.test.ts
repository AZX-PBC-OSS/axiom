import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  applyBuiltin,
  BUILTIN_OPERATORS,
  EXPR_OPERATORS,
  IMPLEMENTED_OPERATORS,
  INTEGER_TEXT_PATTERN,
  parseRestrictedJson,
  PRIMITIVES,
  toMoneyValue,
} from '@azx-pbc/axiom-runtime';
import type {
  CallNode,
  CompareNode,
  CompiledRule,
  IfNode,
  NotNode,
  Primitive,
} from '@azx-pbc/axiom-runtime';

/**
 * The closed AST and the compiled rule set are contracts, not conventions: an illegal
 * node or rule is a type error at the seam where a host or a compiler builds one, so the
 * runtime never has to defend against a state its own types admit.
 *
 * The `@ts-expect-error` directives below are the pins: if a type widens again the
 * directive becomes unused and `pnpm typecheck` fails. The assertions beside them are the
 * other half — a valid node of each kind must still typecheck — so a type that became too
 * narrow fails here as well.
 */
const TRUE = { kind: 'literal', domain: 'boolean', value: true } as const;

describe('the compiled contract refuses illegal states at the type level', () => {
  it('keeps each node kind to its own operator family and arity', () => {
    // @ts-expect-error a compare node's operator is one of `== != < <= > >= in`
    const invalidCompare: CompareNode = { kind: 'compare', op: 'money_plus', args: [] };
    // @ts-expect-error `in` is not a callable built-in
    const invalidCall: CallNode = { kind: 'call', op: 'in', args: [] };
    // @ts-expect-error `not` takes exactly one operand
    const invalidNot: NotNode = { kind: 'not', args: [] };
    // @ts-expect-error `if` takes exactly three operands
    const invalidIf: IfNode = { kind: 'if', args: [] };
    expect([invalidCompare, invalidCall, invalidNot, invalidIf]).toHaveLength(4);

    const compare = { kind: 'compare', op: '==', args: [TRUE, TRUE] } satisfies CompareNode;
    const call = {
      kind: 'call',
      op: 'sum',
      args: [{ kind: 'list', items: [] }],
    } satisfies CallNode;
    const not = { kind: 'not', args: [TRUE] } satisfies NotNode;
    const conditional = { kind: 'if', args: [TRUE, TRUE, TRUE] } satisfies IfNode;
    const arithmetic = {
      kind: 'call',
      op: '*',
      args: [
        { kind: 'literal', domain: 'decimal', value: '1' },
        { kind: 'literal', domain: 'decimal', value: '2' },
      ],
    } satisfies CallNode;
    expect([compare.op, call.op, not.kind, conditional.kind, arithmetic.op]).toEqual([
      '==',
      'sum',
      'not',
      'if',
      '*',
    ]);
  });

  it('keeps the evaluator subset inside the closed built-in family', () => {
    // `ImplementedOperator` and `BuiltinOperator` are derived from separate tuples, so their
    // relationship is a contract rather than a tautology: every operator the evaluator
    // answers from argument values must be a callable built-in of the closed language.
    const builtins = new Set<string>(BUILTIN_OPERATORS);
    const outside = IMPLEMENTED_OPERATORS.filter((op) => !builtins.has(op));
    expect(outside).toEqual([]);
    // The closed set is assembled from three families; a repeated name would make one
    // family's operator ambiguous.
    expect(new Set<string>(EXPR_OPERATORS).size).toBe(EXPR_OPERATORS.length);
  });

  it('requires the members a rule kind needs', () => {
    const base = {
      ruleId: 'r_check',
      scope: 'field',
      severity: 'block',
      evaluateOn: 'client',
      expr: TRUE,
    } as const;
    // @ts-expect-error a validate rule states the message key it raises
    const invalidValidate: CompiledRule = { ...base, kind: 'validate' };
    // @ts-expect-error a gate rule declares the items it always reports
    const invalidGate: CompiledRule = { ...base, kind: 'gate', messageKey: 'gate.items' };
    expect([invalidValidate, invalidGate]).toHaveLength(2);

    const validate = {
      ...base,
      kind: 'validate',
      messageKey: 'validate.check',
    } satisfies CompiledRule;
    const gate = {
      ...base,
      kind: 'gate',
      messageKey: 'gate.items',
      gate: { hard: true, items: [{ itemId: 'g_one', messageKey: 'gate.one', expr: TRUE }] },
    } satisfies CompiledRule;
    expect([validate.kind, gate.kind]).toEqual(['validate', 'gate']);
  });
});

describe('the primitive inventory', () => {
  it('states the seventeen primitives in model order and derives Primitive from the tuple', () => {
    expect(PRIMITIVES).toEqual([
      'string',
      'boolean',
      'integer',
      'decimal',
      'money',
      'date',
      'instant',
      'time',
      'media_ref',
      'signature_ref',
      'timeslot',
      'quantity',
      'duration',
      'address',
      'coordinate',
      'record',
      'array',
    ]);
    expect(new Set(PRIMITIVES).size).toBe(PRIMITIVES.length);
    expectTypeOf<Primitive>().toEqualTypeOf<(typeof PRIMITIVES)[number]>();
    expectTypeOf<Primitive>().toExtend<string>();
  });
});

describe('canonical integer text', () => {
  // One pattern is the authority for the spelling (`MODEL-2.1.5`, `EXPR-7.2.9`): the reader
  // that ingests JSON, the money value reader and `parse_integer` all ask it rather than
  // carrying a copy, so the three cannot drift about what an integer spelling is.
  it.each(['0', '1', '-1', '10', '-9007199254740991', '9007199254740991'])('admits %s', (text) => {
    expect(INTEGER_TEXT_PATTERN.test(text)).toBe(true);
  });

  it.each(['-0', '01', '+1', '1.0', '1e3', '', ' 1', '1 ', '--1', '0x1', '00'])(
    'refuses %s',
    (text) => {
      expect(INTEGER_TEXT_PATTERN.test(text)).toBe(false);
    },
  );

  it('is the one rule the three integer readers apply', () => {
    // The JSON reader keeps its own reason for `-0` so a diagnostic can say what it saw, and
    // the other two sites take the pattern's answer as the whole rule.
    expect(() => parseRestrictedJson('-0')).toThrow(/negative zero/);
    expect(() => toMoneyValue({ minor: '-0', currency: 'AUD', scale: 2 })).toThrow(
      /canonical integer/,
    );
    expect(applyBuiltin('parse_integer', ['-0'])).toBeNull();
    expect(applyBuiltin('parse_integer', ['01'])).toBeNull();
    expect(applyBuiltin('parse_integer', ['-7'])).toBe(-7);
  });
});
