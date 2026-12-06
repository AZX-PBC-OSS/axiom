import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compile, parseExpr, printExpr } from '@azx-pbc/axiom-compiler';
import type { ComparisonOperator, ExprNode } from '@azx-pbc/axiom-runtime';

/**
 * `printExpr` on trees the *source* generator cannot reach. The suite in `print-expr.test.ts`
 * starts every sample at the parser, so it can only prove the printer on trees some source
 * spells. The builder that consumes this printer constructs trees instead, so these samples
 * start at the tree: a placement lattice over every node kind, an AST-directed property whose
 * samples include trees no source spells, and the shapes the grammar reaches only through
 * nesting the source generator never builds.
 *
 * The invariant every case asserts is the ticket's promise and nothing weaker: a returned
 * source re-parses to *the same tree*, and a tree with no source comes back refused. A refusal
 * is never a finding here — emitting a near miss is.
 */

const RUNS = 250;

function path(value: string): ExprNode {
  return { kind: 'path', path: value };
}

/** The AST of `source`, for the cases where a parse refusal would be the finding. */
function ast(source: string): ExprNode {
  const parsed = parseExpr(source);
  if (!parsed.ok) {
    throw new Error(
      `\`${source}\` did not parse: ${parsed.diagnostics.map((entry) => entry.detail).join(' | ')}`,
    );
  }
  return parsed.node;
}

/** Prints, or raises the refusal as the failure the case is looking for. */
function printed(node: ExprNode): string {
  const result = printExpr(node);
  if (!result.ok) throw new Error(`the printer refused: ${result.reason}: ${result.detail}`);
  return result.source;
}

/** A spellable leaf or sub-expression: every node kind, in a reachable nesting. */
const CHILDREN: readonly (readonly [string, () => ExprNode])[] = [
  ['integer', () => ({ kind: 'literal', domain: 'integer', value: 1 })],
  ['negative integer', () => ({ kind: 'literal', domain: 'integer', value: -1 })],
  ['decimal', () => ({ kind: 'literal', domain: 'decimal', value: '1.5' })],
  ['negative decimal', () => ({ kind: 'literal', domain: 'decimal', value: '-1.5' })],
  ['string', () => ({ kind: 'literal', domain: 'string', value: 'a b' })],
  ['boolean', () => ({ kind: 'literal', domain: 'boolean', value: true })],
  ['null', () => ({ kind: 'literal', domain: 'null', value: null })],
  ['date', () => ({ kind: 'literal', domain: 'date', value: '2026-11-21' })],
  ['instant', () => ({ kind: 'literal', domain: 'instant', value: '2026-11-21T00:00:00.000Z' })],
  [
    'money',
    () => ({
      kind: 'literal',
      domain: 'money',
      value: { minor: '1050', currency: 'AUD', scale: 2 },
    }),
  ],
  ['path', () => path('f_a')],
  ['implicit-binder path', () => path('$it.f_a')],
  ['list', () => ({ kind: 'list', items: [path('f_a'), path('f_b')] })],
  ['empty list', () => ({ kind: 'list', items: [] })],
  ['not over a path', () => ({ kind: 'not', args: [path('f_a')] })],
  [
    'not over a comparison',
    () => ({
      kind: 'not',
      args: [{ kind: 'compare', op: '==', args: [path('f_a'), path('f_b')] }],
    }),
  ],
  ['and', () => ({ kind: 'and', args: [path('f_a'), path('f_b')] })],
  ['or', () => ({ kind: 'or', args: [path('f_a'), path('f_b')] })],
  ['coalesce', () => ({ kind: 'coalesce', args: [path('f_a'), path('f_b')] })],
  ['comparison', () => ({ kind: 'compare', op: '<', args: [path('f_a'), path('f_b')] })],
  [
    'membership',
    () => ({
      kind: 'compare',
      op: 'in',
      args: [path('f_a'), { kind: 'list', items: [path('f_b')] }],
    }),
  ],
  ['conditional', () => ({ kind: 'if', args: [path('f_a'), path('f_b'), path('f_c')] })],
  ['binary +', () => ({ kind: 'call', op: '+', args: [path('f_a'), path('f_b')] })],
  [
    'three-operand +',
    () => ({ kind: 'call', op: '+', args: [path('f_a'), path('f_b'), path('f_c')] }),
  ],
  ['unary -', () => ({ kind: 'call', op: '-', args: [path('f_a')] })],
  ['binary -', () => ({ kind: 'call', op: '-', args: [path('f_a'), path('f_b')] })],
  ['binary *', () => ({ kind: 'call', op: '*', args: [path('f_a'), path('f_b')] })],
  [
    'three-operand *',
    () => ({ kind: 'call', op: '*', args: [path('f_a'), path('f_b'), path('f_c')] }),
  ],
  ['built-in call', () => ({ kind: 'call', op: 'len', args: [path('f_items')] })],
  [
    'two-argument call',
    () => ({ kind: 'call', op: 'is_unique', args: [path('f_a'), path('f_b')] }),
  ],
];

/** Every form that places a sub-expression, with the slot the child occupies. */
const PARENTS: readonly (readonly [string, (inner: ExprNode) => ExprNode])[] = [
  ['and left', (inner) => ({ kind: 'and', args: [inner, path('f_b')] })],
  ['and right', (inner) => ({ kind: 'and', args: [path('f_a'), inner] })],
  ['and middle of three', (inner) => ({ kind: 'and', args: [path('f_a'), inner, path('f_c')] })],
  ['or left', (inner) => ({ kind: 'or', args: [inner, path('f_b')] })],
  ['or right', (inner) => ({ kind: 'or', args: [path('f_a'), inner] })],
  ['or middle of three', (inner) => ({ kind: 'or', args: [path('f_a'), inner, path('f_c')] })],
  ['?? left', (inner) => ({ kind: 'coalesce', args: [inner, path('f_b')] })],
  ['?? right', (inner) => ({ kind: 'coalesce', args: [path('f_a'), inner] })],
  [
    '?? middle of three',
    (inner) => ({ kind: 'coalesce', args: [path('f_a'), inner, path('f_c')] }),
  ],
  ['comparison left', (inner) => ({ kind: 'compare', op: '==', args: [inner, path('f_b')] })],
  ['comparison right', (inner) => ({ kind: 'compare', op: '==', args: [path('f_a'), inner] })],
  ['membership left', (inner) => ({ kind: 'compare', op: 'in', args: [inner, path('f_items')] })],
  ['membership right', (inner) => ({ kind: 'compare', op: 'in', args: [path('f_a'), inner] })],
  ['not', (inner) => ({ kind: 'not', args: [inner] })],
  ['unary -', (inner) => ({ kind: 'call', op: '-', args: [inner] })],
  ['- left', (inner) => ({ kind: 'call', op: '-', args: [inner, path('f_b')] })],
  ['- right', (inner) => ({ kind: 'call', op: '-', args: [path('f_a'), inner] })],
  ['+ left', (inner) => ({ kind: 'call', op: '+', args: [inner, path('f_b')] })],
  ['+ right', (inner) => ({ kind: 'call', op: '+', args: [path('f_a'), inner] })],
  [
    '+ middle of three',
    (inner) => ({ kind: 'call', op: '+', args: [path('f_a'), inner, path('f_c')] }),
  ],
  ['* left', (inner) => ({ kind: 'call', op: '*', args: [inner, path('f_b')] })],
  ['* right', (inner) => ({ kind: 'call', op: '*', args: [path('f_a'), inner] })],
  [
    '* middle of three',
    (inner) => ({ kind: 'call', op: '*', args: [path('f_a'), inner, path('f_c')] }),
  ],
  ['list item', (inner) => ({ kind: 'list', items: [inner, path('f_b')] })],
  ['middle list item', (inner) => ({ kind: 'list', items: [path('f_a'), inner, path('f_b')] })],
  ['if condition', (inner) => ({ kind: 'if', args: [inner, path('f_b'), path('f_c')] })],
  ['if then', (inner) => ({ kind: 'if', args: [path('f_a'), inner, path('f_c')] })],
  ['if else', (inner) => ({ kind: 'if', args: [path('f_a'), path('f_b'), inner] })],
  ['call argument', (inner) => ({ kind: 'call', op: 'len', args: [inner] })],
  [
    'second call argument',
    (inner) => ({ kind: 'call', op: 'is_unique', args: [path('f_a'), inner] }),
  ],
  [
    'comprehension source',
    (inner) => ({
      kind: 'call',
      op: 'sum',
      args: [
        { kind: 'comprehension', binder: { name: 'm' }, source: inner, valueExpr: path('m.f_a') },
      ],
    }),
  ],
  [
    'comprehension projection',
    (inner) => ({
      kind: 'call',
      op: 'sum',
      args: [
        { kind: 'comprehension', binder: { name: 'm' }, source: path('f_items'), valueExpr: inner },
      ],
    }),
  ],
  [
    'comprehension filter',
    (inner) => ({
      kind: 'call',
      op: 'sum',
      args: [
        {
          kind: 'comprehension',
          binder: { name: 'm' },
          source: path('f_items'),
          valueExpr: path('m.f_a'),
          predicate: inner,
        },
      ],
    }),
  ],
  [
    'predicate comprehension body',
    (inner) => ({
      kind: 'call',
      op: 'all',
      args: [
        { kind: 'comprehension', binder: { name: 'm' }, source: path('f_items'), predicate: inner },
      ],
    }),
  ],
];

describe('printExpr placement lattice', () => {
  const cases = PARENTS.flatMap(([parentLabel, wrap]) =>
    CHILDREN.map(
      ([childLabel, make]) => [`${childLabel} inside ${parentLabel}`, wrap, make] as const,
    ),
  );

  it.each(cases)('prints %s so the tree reads back exactly', (_label, wrap, make) => {
    const node = wrap(make());
    const result = printExpr(node);
    expect(
      result.ok,
      `the printer refused: ${result.ok ? '' : `${result.reason}: ${result.detail}`}`,
    ).toBe(true);
    if (!result.ok) return;
    expect(ast(result.source)).toEqual(node);
  });
});

/**
 * The grammar's compound forms over `inner`, so one lattice serves both generators below.
 * Every constructor here is one a source spells; the comprehension forms are added separately.
 */
function compoundForms(inner: fc.Arbitrary<ExprNode>): fc.Arbitrary<ExprNode>[] {
  const pair = fc.tuple(inner, inner);
  const triple = fc.tuple(inner, inner, inner);
  const comparison = fc.constantFrom<ComparisonOperator>('==', '!=', '<', '<=', '>', '>=', 'in');
  return [
    pair.map(([left, right]) => ({ kind: 'and', args: [left, right] })),
    pair.map(([left, right]) => ({ kind: 'or', args: [left, right] })),
    pair.map(([left, right]) => ({ kind: 'coalesce', args: [left, right] })),
    triple.map((args) => ({ kind: 'coalesce', args })),
    fc
      .tuple(comparison, inner, inner)
      .map(([op, left, right]) => ({ kind: 'compare', op, args: [left, right] })),
    inner.map((only) => ({ kind: 'not', args: [only] })),
    triple.map((args) => ({ kind: 'if', args })),
    inner.map((only) => ({ kind: 'call', op: '-', args: [only] })),
    pair.map((args) => ({ kind: 'call', op: '-', args })),
    triple.map((args) => ({ kind: 'call', op: '+', args })),
    triple.map((args) => ({ kind: 'call', op: '*', args })),
    inner.map((only) => ({ kind: 'call', op: 'len', args: [only] })),
    inner.map((only) => ({ kind: 'list', items: [only] })),
  ];
}

/**
 * Trees a source always spells: every node kind the grammar has, composed at any depth. No
 * comprehension appears at any position, so a refusal here is a defect in the ladder rather
 * than a tree with no source form.
 */
const SPELLABLE: fc.Arbitrary<ExprNode> = fc.letrec<{ expression: ExprNode }>((tie) => {
  const expression = tie('expression');
  return {
    expression: fc.oneof(
      { maxDepth: 3, withCrossShrink: true },
      ...CHILDREN.map(([, make]) => fc.constant(null).map(() => make())),
      ...compoundForms(expression),
    ),
  };
}).expression;

/** The same lattice plus the shapes a source cannot spell and a builder can still hand over. */
const ANY_EXPRESSION: fc.Arbitrary<ExprNode> = fc.letrec<{ expression: ExprNode }>((tie) => {
  const expression = tie('expression');
  return {
    expression: fc.oneof(
      { maxDepth: 3, withCrossShrink: true },
      ...CHILDREN.map(([, make]) => fc.constant(null).map(() => make())),
      ...compoundForms(expression),
      // A one-operand connective has no syntax.
      expression.map((only) => ({ kind: 'and', args: [only] }) as ExprNode),
      // A comprehension whose binder or members a source cannot read back.
      fc.tuple(expression, fc.constantFrom('m', 'and', 'Line')).map(([source, name]) => ({
        kind: 'call' as const,
        op: 'sum' as const,
        args: [
          {
            kind: 'comprehension' as const,
            binder: { name },
            source,
            valueExpr: path(`${name}.f_a`),
          },
        ],
      })),
      // A predicate aggregate carrying a projection, which no source states.
      fc.tuple(expression, expression).map(([valueExpr, predicate]) => ({
        kind: 'call' as const,
        op: 'all' as const,
        args: [
          {
            kind: 'comprehension' as const,
            binder: { name: 'm' },
            source: path('f_items'),
            valueExpr,
            predicate,
          },
        ],
      })),
      // A comprehension with no body, and one placed where the grammar allows no comprehension.
      fc.constant({
        kind: 'comprehension',
        binder: { name: 'm' },
        source: path('f_items'),
      } as ExprNode),
      expression.map(
        (body) =>
          ({
            kind: 'call',
            op: 'len',
            args: [
              {
                kind: 'comprehension',
                binder: { name: 'm' },
                source: path('f_items'),
                predicate: body,
              },
            ],
          }) as ExprNode,
      ),
      fc.constant({ kind: 'literal', domain: 'media_ref', value: { mediaId: 'm_1' } } as ExprNode),
      expression.map(() => ({ kind: 'literal', domain: 'record', value: { a: 1 } }) as ExprNode),
    ),
  };
}).expression;

describe('printExpr from a tree, not from source', () => {
  it('prints every tree a source can spell, at any depth, so it reads back exactly', () => {
    fc.assert(
      fc.property(SPELLABLE, (node) => {
        const result = printExpr(node);
        expect(
          result.ok,
          `the printer refused a spellable tree: ${result.ok ? '' : `${result.reason}: ${result.detail}`}`,
        ).toBe(true);
        if (!result.ok) return;
        expect(ast(result.source)).toEqual(node);
      }),
      { numRuns: RUNS },
    );
  });

  it('never emits source that reads back as a different tree', () => {
    fc.assert(
      fc.property(ANY_EXPRESSION, (node) => {
        // A raise is the finding: the ticket's no-throw contract covers what the walk reaches.
        const result = printExpr(node);
        if (!result.ok) return;
        const reparsed = parseExpr(result.source);
        expect(reparsed.ok, `the printer emitted \`${result.source}\` unreadable`).toBe(true);
        if (!reparsed.ok) return;
        expect(reparsed.node).toEqual(node);
      }),
      { numRuns: RUNS },
    );
  });

  it('is a textual fixpoint on a builder-made tree', () => {
    fc.assert(
      fc.property(ANY_EXPRESSION, (node) => {
        const first = printExpr(node);
        fc.pre(first.ok);
        if (!first.ok) return;
        const second = printExpr(ast(first.source));
        expect(second.ok).toBe(true);
        if (!second.ok) return;
        expect(second.source).toBe(first.source);
      }),
      { numRuns: RUNS },
    );
  });
});

describe('printExpr on shapes the source generator never builds', () => {
  it.each<readonly [string, string]>([
    ['double negation', 'not not f_a'],
    ['negated negation', '- -f_a'],
    ['negation of not', '-not f_a'],
    ['not of negation', 'not -f_a'],
    ['three-operand +', 'f_a + f_b + f_c'],
    ['three-operand *', 'f_a * f_b * f_c'],
    ['left-nested subtraction chain', 'f_a - f_b - f_c'],
    ['right-nested subtraction', 'f_a - (f_b - f_c)'],
    ['unary minus over a sum', '-(f_a + f_b)'],
    ['unary minus over a product', '-(f_a * f_b)'],
    ['precedence across not and *', 'not f_a * f_b'],
    ['nested conditional', 'if(f_a, if(f_b, f_c, f_d), f_e)'],
    ['double negation of a negative literal', '- -1'],
    ['negated negative decimal', '-(decimal "-1.5")'],
    ['money with a zero scale', 'money { "minor": "0", "currency": "AUD", "scale": 0 }'],
    ['implicit binder member chain', '$it.f_a.b'],
    // `[EXPR-3.1.2]` admits a comprehension in an outer comprehension's *source*, through an
    // aggregate call; the source generator only ever puts a path there.
    ['comprehension inside an outer source', 'all(m in sum(x in f_items: x): m > 0)'],
    ['aggregate inside a comprehension filter', 'sum(m in f_items: m.f_a if m.f_b > 0)'],
  ])('round-trips %s', (_label, source) => {
    const parsed = ast(source);
    const result = printExpr(parsed);
    expect(
      result.ok,
      `the printer refused: ${result.ok ? '' : `${result.reason}: ${result.detail}`}`,
    ).toBe(true);
    if (!result.ok) return;
    expect(ast(result.source)).toEqual(parsed);
  });

  it.each<readonly [string, string]>([
    ['a control code', '"\u{1}"'],
    ['the unit separator', '"\u{1f}"'],
    ['delete', '"\u{7f}"'],
    ['nul', '"\u{0}"'],
    ['an astral scalar value', '"\u{10ffff}"'],
    ['a line separator', '"\u{2028}"'],
  ])('round-trips a string holding %s', (_label, source) => {
    const parsed = ast(source);
    expect(ast(printed(parsed))).toEqual(parsed);
  });

  it('prints a string built from a document as readable text, not as an escape alone', () => {
    // A document carries the value, not the author's escape, so the printer must produce some
    // spelling the lexer reads back — the control characters are the ones an author never writes.
    const value = `${String.fromCodePoint(1)}${String.fromCodePoint(0x7f)}\u{1F600}`;
    const node: ExprNode = { kind: 'literal', domain: 'string', value };
    expect(ast(printed(node))).toEqual(node);
  });
});

describe('printExpr at the nesting budget', () => {
  /** `[EXPR-3.1.4]`/`[EXPR-17.1.1]`: 32 levels, so 31 `not`s over a leaf is the deepest tree. */
  function negationChain(depth: number): ExprNode {
    let node: ExprNode = path('f_a');
    for (let level = 0; level < depth; level += 1) node = { kind: 'not', args: [node] };
    return node;
  }

  it('prints the deepest tree the grammar admits, and its text still nests', () => {
    // A printer that spends one nesting level more per form than the parser allows would refuse
    // this tree silently, which is the off-by-one no round-trip sample reaches.
    const deepest = negationChain(31);
    expect(ast(`${'not '.repeat(31)}f_a`)).toEqual(deepest);
    expect(ast(printed(deepest))).toEqual(deepest);
  });

  it('refuses a tree past the budget rather than emitting text the parser refuses', () => {
    const tooDeep = negationChain(40);
    const result = printExpr(tooDeep);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('self_check_failed');
    expect(result).not.toHaveProperty('source');
  });

  it('refuses a tree no parser produces instead of overflowing the host stack', () => {
    // The spelling walk recurses, so a tree deeper than `[EXPR-3.1.4]` allows reaches the host
    // stack limit before the self-check's parse can refuse it. 3900 levels stay inside the
    // 4000-node budget, so only the depth bound answers it — the same failure
    // `checkExpressionBudget` walks iteratively to prevent, and the printer owes a refusal
    // rather than a `RangeError` escaping a function documented never to raise.
    const result = printExpr(negationChain(3900));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('self_check_failed');
    expect(result).not.toHaveProperty('source');
  });
});

/**
 * The printer's real input is the expression `compile()` produced from a document — the shape a
 * builder reads out of an artifact — not a tree a test assembled. These cases start where the
 * consumer starts, so a compile-time normalisation the printer could not spell surfaces here
 * directly rather than downstream in a consumer.
 */
describe('printExpr on a compiled document expression', () => {
  /** A compiled-form document whose one rule carries `expr`; cases replace only that member. */
  function documentSource(expr: unknown, fieldId: string): string {
    return JSON.stringify({
      schemaId: 'test_print_pipeline',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
        {
          fieldId: 'f_items',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_code' },
          fields: [
            { fieldId: 'f_code', primitive: 'string', control: 'text' },
            { fieldId: 'f_points', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
      messages: { m_check: { en: 'ok' } },
      rules: [
        {
          ruleId: 'r_check',
          kind: 'validate',
          scope: 'field',
          fieldId,
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'm_check',
          expr,
        },
      ],
    });
  }

  /** The compiled expression of a document the compiler accepted, or the refusal that stopped it. */
  function compiledExpr(
    expr: unknown,
    fieldId: string,
  ): { readonly ok: boolean; readonly node?: ExprNode } {
    const result = compile(documentSource(expr, fieldId));
    if (!result.ok) return { ok: false };
    const [rule] = result.schema.rules ?? [];
    if (rule === undefined) throw new Error('the compiled schema carries no rule');
    return { ok: true, node: rule.expr };
  }

  const items = path('f_items');

  it('prints a compiled projection-with-filter comprehension back to its own tree', () => {
    const expr = {
      kind: 'and',
      args: [
        {
          kind: 'compare',
          op: '>',
          args: [
            {
              kind: 'call',
              op: 'sum',
              args: [
                {
                  kind: 'comprehension',
                  binder: { name: 'i' },
                  source: items,
                  valueExpr: { kind: 'call', op: 'to_decimal', args: [path('i.f_points')] },
                  predicate: {
                    kind: 'compare',
                    op: '>',
                    args: [path('i.f_points'), { kind: 'literal', domain: 'integer', value: 0 }],
                  },
                },
              ],
            },
            { kind: 'literal', domain: 'decimal', value: '0' },
          ],
        },
        {
          kind: 'compare',
          op: '>=',
          args: [
            {
              kind: 'call',
              op: 'count_where',
              args: [
                {
                  kind: 'comprehension',
                  binder: { name: 'i' },
                  source: items,
                  predicate: { kind: 'call', op: 'present', args: [path('i.f_code')] },
                },
              ],
            },
            { kind: 'literal', domain: 'integer', value: 2 },
          ],
        },
      ],
    };
    const compiled = compiledExpr(expr, 'f_flag');
    expect(compiled.ok, 'the document did not compile').toBe(true);
    if (!compiled.ok || compiled.node === undefined) return;
    // The compiled tree, not the authored one: `compile()` may normalise what it was given.
    expect(ast(printed(compiled.node))).toEqual(compiled.node);
  });

  it('refuses a compiled comprehension no source spells, instead of emitting lossy source', () => {
    // The metaschema admits `valueExpr` on a predicate aggregate (only the aggregate's own
    // `op` decides which body is legal, and a comprehension node cannot see it), so a
    // compiled-form document can carry this tree and `compile()` accepts it. Nothing the
    // grammar reads yields it back, so the printer must refuse rather than drop the projection.
    const expr = {
      kind: 'call',
      op: 'all',
      args: [
        {
          kind: 'comprehension',
          binder: { name: 'i' },
          source: items,
          valueExpr: path('f_flag'),
          predicate: { kind: 'call', op: 'present', args: [path('i.f_code')] },
        },
      ],
    };
    const compiled = compiledExpr(expr, 'f_flag');
    expect(compiled.ok, 'the document did not compile').toBe(true);
    if (!compiled.ok || compiled.node === undefined) return;
    const result = printExpr(compiled.node);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('self_check_failed');
    expect(result).not.toHaveProperty('source');
  });
});
