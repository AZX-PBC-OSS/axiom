import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compile as compileDocument, compileExpr } from '@azx-pbc/axiom-compiler';
import { evaluate as evaluateDocument, evaluateExpr } from '@azx-pbc/axiom-runtime';
import type {
  CompiledExpression,
  EvaluationInput,
  ExprEvaluation,
  ExpressionDeclarations,
  Outcome,
} from '@azx-pbc/axiom-runtime';

/**
 * `is_unique(xs)` and `is_unique(xs, key)`: the outcome depends on the
 * multiset of elements, never on the order they arrive in, and an undecidable element wins
 * over a duplicate while a duplicate wins over a decided `true`.
 */

const declarations: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_a', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_b', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_c', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_d', primitive: 'integer', control: 'integer' },
    {
      fieldId: 'f_left',
      primitive: 'record',
      fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }],
    },
    {
      fieldId: 'f_right',
      primitive: 'record',
      fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }],
    },
    {
      fieldId: 'f_third',
      primitive: 'record',
      fields: [{ fieldId: 'f_key', primitive: 'string', control: 'text' }],
    },
  ],
};

function compile(source: string) {
  const result = compileExpr(source, declarations);
  if (!result.ok) {
    throw new Error(
      `\`${source}\` did not compile: ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code}: ${diagnostic.detail}`)
        .join(' | ')}`,
    );
  }
  return result.expression;
}

function evaluate(source: string, input: EvaluationInput): ExprEvaluation {
  return evaluateExpr(compile(source), input, {});
}

function outcome(source: string, input: EvaluationInput): Outcome | 'value' | 'failed' {
  const result = evaluate(source, input);
  return result.kind === 'outcome' ? result.outcome : result.kind;
}

describe('the one-argument scalar form', () => {
  it.each([
    ['is_unique([1, 2, 3])', {}, 'PASS'],
    ['is_unique([1, 2, 1])', {}, 'FAIL'],
    ['is_unique([])', {}, 'PASS'],
    ['is_unique([f_a, f_b])', { values: { f_a: 7, f_b: 8 } }, 'PASS'],
    ['is_unique([f_a, f_b])', { values: { f_a: 7, f_b: 7 } }, 'FAIL'],
    // An integer and a decimal that widen to one value are one value.
    ['is_unique([decimal "7", 7])', {}, 'FAIL'],
    ['is_unique([decimal "7", 8])', {}, 'PASS'],
    // Absence is a missing reading, so uniqueness is unprovable rather than `true`.
    ['is_unique([f_a, f_b])', { values: { f_a: 7 } }, 'UNKNOWN'],
    [
      'is_unique([f_a, f_b])',
      { values: { f_a: 7, f_b: 7 }, redacted: [{ fieldId: 'f_a' }] },
      'DEFERRED',
    ],
  ])('%s with %j is %s', (source, input, expected) => {
    expect(outcome(source, input as EvaluationInput)).toBe(expected);
  });

  it('refuses a key argument that is not a path', () => {
    const result = compileExpr('is_unique([1, 2], "f_key")', declarations);
    expect(result.ok ? undefined : result.diagnostics[0]?.code).toBe('TYPE_MISMATCH');
  });
});

describe('the two-argument record form', () => {
  const rows = (keys: readonly (string | undefined)[]): EvaluationInput => ({
    values: {
      f_items: keys.flatMap((key, index) =>
        key === undefined ? [{}] : [{ f_row: `r${String(index)}`, f_code: key }],
      ),
    },
  });

  const recordDeclarations: ExpressionDeclarations = {
    fields: [
      {
        fieldId: 'f_items',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row' },
        fields: [
          { fieldId: 'f_row', primitive: 'string', control: 'text' },
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
        ],
      },
    ],
  };

  function recordOutcome(keys: readonly (string | undefined)[]): Outcome | 'value' | 'failed' {
    return evaluated(rows(keys));
  }

  function recordOutcomeWith(
    items: readonly Readonly<Record<string, unknown>>[],
  ): Outcome | 'value' | 'failed' {
    return evaluated({ values: { f_items: items } });
  }

  function evaluated(input: EvaluationInput): Outcome | 'value' | 'failed' {
    const compiled = compileExpr('is_unique(f_items, f_code)', recordDeclarations);
    if (!compiled.ok) throw new Error(compiled.diagnostics[0]?.detail);
    const result = evaluateExpr(compiled.expression, input, {});
    return result.kind === 'outcome' ? result.outcome : result.kind;
  }

  it.each([
    [['A', 'B'], 'PASS'],
    [['A', 'A'], 'FAIL'],
    [[], 'PASS'],
    [['A', undefined], 'UNKNOWN'],
    [[undefined, 'A'], 'UNKNOWN'],
  ])('%j is %s', (keys, expected) => {
    expect(recordOutcome(keys as readonly (string | undefined)[])).toBe(expected);
  });

  it('refuses the one-argument form over a record list, which has no scalar to compare', () => {
    const refused = compileExpr('is_unique(f_items)', recordDeclarations);
    expect(refused.ok ? undefined : refused.diagnostics[0]?.code).toBe('TYPE_MISMATCH');
  });

  it('treats a null key as the empty value equality compares', () => {
    // `null` is the empty value, so two of them are one key and one beside a
    // decided key is not. The answer is a duplicate either way, which blocks a uniqueness rule.
    expect(recordOutcome([undefined, undefined])).toBe('UNKNOWN');
    expect(
      recordOutcomeWith([
        { f_row: 'r1', f_code: null },
        { f_row: 'r2', f_code: null },
      ]),
    ).toBe('FAIL');
    expect(
      recordOutcomeWith([
        { f_row: 'r1', f_code: null },
        { f_row: 'r2', f_code: 'A' },
      ]),
    ).toBe('PASS');
  });
});

/** What one element of a list literal is: a readable value, absent, or withheld. */
type ElementState = 'present' | 'absent' | 'redacted';

/**
 * The outcome the multiset decides, shared by both arities: a missing reading beats a withheld
 * one, a withheld one beats a duplicate, and a duplicate beats `true`.
 */
function expectedOutcome(entries: readonly { state: ElementState; key: string }[]): Outcome {
  if (entries.some((entry) => entry.state === 'absent')) return 'UNKNOWN';
  if (entries.some((entry) => entry.state === 'redacted')) return 'DEFERRED';
  const decided = entries.filter((entry) => entry.state === 'present').map((entry) => entry.key);
  return new Set(decided).size === decided.length ? 'PASS' : 'FAIL';
}

describe('outcome precedence is independent of element order (one argument)', () => {
  const MEMBERS = ['f_a', 'f_b', 'f_c'] as const;

  type Assignment = Readonly<
    Record<(typeof MEMBERS)[number], { state: ElementState; value: number }>
  >;

  const assignment: fc.Arbitrary<Assignment> = fc.record({
    f_a: fc.record({
      state: fc.constantFrom<ElementState>('present', 'absent', 'redacted'),
      value: fc.integer({ min: 1, max: 3 }),
    }),
    f_b: fc.record({
      state: fc.constantFrom<ElementState>('present', 'absent', 'redacted'),
      value: fc.integer({ min: 1, max: 3 }),
    }),
    f_c: fc.record({
      state: fc.constantFrom<ElementState>('present', 'absent', 'redacted'),
      value: fc.integer({ min: 1, max: 3 }),
    }),
  });

  const entriesOf = (input: Assignment) =>
    MEMBERS.map((member) => ({ state: input[member].state, key: String(input[member].value) }));

  function inputOf(input: Assignment): EvaluationInput {
    const values: Record<string, unknown> = {};
    const redacted: { fieldId: string }[] = [];
    for (const member of MEMBERS) {
      const entry = input[member];
      if (entry.state === 'absent') continue;
      values[member] = entry.value;
      if (entry.state === 'redacted') redacted.push({ fieldId: member });
    }
    return redacted.length === 0 ? { values } : { values, redacted };
  }

  it('decides the same outcome for every permutation of the same elements', () => {
    fc.assert(
      fc.property(assignment, (input) => {
        const expected = expectedOutcome(entriesOf(input));
        const evaluated = inputOf(input);
        for (const order of permutations(MEMBERS)) {
          const source = `is_unique([${order.join(', ')}])`;
          expect(outcome(source, evaluated), `${source} with ${JSON.stringify(evaluated)}`).toBe(
            expected,
          );
        }
      }),
      { numRuns: 60 },
    );
  });
});

describe('outcome precedence is independent of element order (two arguments)', () => {
  const MEMBERS = ['f_left', 'f_right', 'f_third'] as const;

  /** One input, as the state of each of the three declared record fields. */
  type Assignment = Readonly<
    Record<(typeof MEMBERS)[number], { state: ElementState; key: string }>
  >;

  const assignment: fc.Arbitrary<Assignment> = fc.record({
    f_left: fc.record({
      state: fc.constantFrom<ElementState>('present', 'absent', 'redacted'),
      key: fc.constantFrom('A', 'B'),
    }),
    f_right: fc.record({
      state: fc.constantFrom<ElementState>('present', 'absent', 'redacted'),
      key: fc.constantFrom('A', 'B'),
    }),
    f_third: fc.record({
      state: fc.constantFrom<ElementState>('present', 'absent', 'redacted'),
      key: fc.constantFrom('A', 'B'),
    }),
  });

  const entriesOf = (input: Assignment) =>
    MEMBERS.map((member) => ({ state: input[member].state, key: input[member].key }));

  function inputFor(input: Assignment): EvaluationInput {
    const values: Record<string, unknown> = {};
    const redacted: { fieldId: string }[] = [];
    for (const member of MEMBERS) {
      const entry = input[member];
      if (entry.state === 'absent') continue;
      values[member] = { f_key: entry.key };
      if (entry.state === 'redacted') redacted.push({ fieldId: member });
    }
    return redacted.length === 0 ? { values } : { values, redacted };
  }

  it('decides the same outcome for every permutation of the same elements', () => {
    fc.assert(
      fc.property(assignment, (input) => {
        const expected = expectedOutcome(entriesOf(input));
        for (const order of permutations(MEMBERS)) {
          const source = `is_unique([${order.join(', ')}], f_key)`;
          expect(
            outcome(source, inputFor(input)),
            `${source} with ${JSON.stringify(inputFor(input))}`,
          ).toBe(expected);
        }
      }),
      { numRuns: 120 },
    );
  });
});

/**
 * The declarations the numeric and computed cases share, and the outcome helper both use.
 * They live at module scope so a later block can assert the same list two ways.
 */
const numeric: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_count', primitive: 'integer', control: 'integer' },
    { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
    { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
    { fieldId: 'f_note', primitive: 'string', control: 'text' },
  ],
};

function numericOutcome(
  source: string,
  values: Record<string, unknown>,
): Outcome | 'value' | 'failed' {
  const compiled = compileExpr(source, numeric);
  if (!compiled.ok) throw new Error(compiled.diagnostics[0]?.detail);
  const result = evaluateExpr(compiled.expression, { values }, {});
  return result.kind === 'outcome' ? result.outcome : result.kind;
}

/** The same list answers identically whether it is written or computed. */
describe('the one-argument form over a list an expression computed', () => {
  // states one equality rule for both spellings of one list, and
  // makes a computed list answer exactly as the written one: a computed list
  // carries no per-member domain, so an integer beside a decimal widens on the value's
  // canonical shape rather than being compared as two spellings of two
  // domains. One rule must not get two answers from how its list was written.
  it.each([
    [{ f_flag: true, f_count: 7, f_amount: '7' }, 'FAIL'],
    [{ f_flag: true, f_count: 7, f_amount: '8' }, 'PASS'],
    [{ f_flag: true, f_count: 7, f_amount: '7.5' }, 'PASS'],
  ])('answers %j the same whether the list is written or computed', (values, expected) => {
    expect(numericOutcome('is_unique([f_count, f_amount])', values)).toBe(expected);
    expect(numericOutcome('is_unique(if(f_flag, [f_count, f_amount], []))', values)).toBe(expected);
  });
});

/**
 * An open list states no element domain, so uniqueness cannot decide whether a spelling is a
 * number: the integer `7` and the text `"7"` are different values there. The compiler refuses
 * the one-argument form on a statically open list, and the runtime token keeps the wire type so
 * an artifact that still carries one cannot report a duplicate the equality rule denies.
 */
describe('an open list keeps value domains apart', () => {
  const openRoots: ExpressionDeclarations = {
    context: { roots: [{ path: 'entries', primitive: 'array' }] },
  };

  it('refuses the one-argument form on a declared open list', () => {
    const result = compileExpr('is_unique(context.entries)', openRoots);
    expect(result.ok ? 'compiled' : result.diagnostics[0]?.code).toBe('TYPE_MISMATCH');
  });

  it('answers an already-compiled open list without collapsing `7` and `"7"`', () => {
    // A hand-built artifact is the seam the compiler's refusal cannot cover. The runtime
    // still must not collapse two domains into one token.
    const compiled: CompiledExpression = {
      exprVersion: 1,
      declarations: openRoots,
      expr: {
        kind: 'call',
        op: 'is_unique',
        args: [{ kind: 'path', path: 'context.entries' }],
      },
    };
    const result = evaluateExpr(compiled, { values: {}, context: { entries: [7, '7'] } }, {});
    expect(result.kind === 'outcome' ? result.outcome : result.kind).toBe('PASS');
  });

  it('still folds integer and decimal in a typed numeric list', () => {
    expect(numericOutcome('is_unique([f_count, f_amount])', { f_count: 7, f_amount: '7' })).toBe(
      'FAIL',
    );
    expect(
      numericOutcome('is_unique(if(f_flag, [f_count, f_amount], []))', {
        f_flag: true,
        f_count: 7,
        f_amount: '7',
      }),
    ).toBe('FAIL');
  });
});

/** Every ordering of a list, computed once so each property run checks the whole orbit. */
function permutations<T>(items: readonly T[]): readonly (readonly T[])[] {
  if (items.length <= 1) return [items];
  const orders: (readonly T[])[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const rest = [...items.slice(0, index), ...items.slice(index + 1)];
    for (const tail of permutations(rest)) orders.push([items[index] as T, ...tail]);
  }
  return orders;
}

/**
 * The one-argument form reaches a host the way a rule does: through a document that compiles
 * and an artifact that evaluates. The metaschema's call grammar carries `minItems: 1` and
 * leaves per-name arity to the compiler, so the emission gate is where a
 * narrower grammar would have silently made the new arity unreachable.
 */
describe('the one-argument form in a compiled document', () => {
  it('survives the emission gate and evaluates to the same outcome', () => {
    const compiled = compileDocument(
      JSON.stringify({
        schemaId: 'unique_doc',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
          { fieldId: 'f_name', primitive: 'string', control: 'text' },
        ],
        messages: { 'validate.unique': { en: 'unique' } },
        rules: [
          {
            ruleId: 'r_unique',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_code',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'validate.unique',
            expr: 'is_unique([f_code, f_name])',
          },
        ],
      }),
    );
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));

    const duplicate = evaluateDocument(
      compiled.schema,
      { values: { f_code: 'same', f_name: 'same' } },
      {},
    );
    const distinct = evaluateDocument(
      compiled.schema,
      { values: { f_code: 'a', f_name: 'b' } },
      {},
    );
    expect(duplicate.rules[0]?.status).toBe('FAIL');
    expect(distinct.rules[0]?.status).toBe('PASS');
  });
});
