import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseExpr, printExpr } from '@azx-pbc/axiom-compiler';
import type { PrintRefusal } from '@azx-pbc/axiom-compiler';
import type { ExprNode } from '@azx-pbc/axiom-runtime';

/**
 * `printExpr` is the parser's inverse: the canonical source of a tree re-parses to *that* tree,
 * never merely to an equal-valued one. The laws below are the drift gate between the emitter and
 * the grammar — AST equality for the round trip, and byte equality for the fixpoint.
 */

const RUNS = 250;

/** A path node, for the hand-built trees below. */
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

/** The canonical source of a tree, for the cases where a refusal would be the finding. */
function printed(node: ExprNode): string {
  const result = printExpr(node);
  if (!result.ok) throw new Error(`the printer refused: ${result.reason}: ${result.detail}`);
  return result.source;
}

function decimalLiteral(value: string): ExprNode {
  return { kind: 'literal', domain: 'decimal', value };
}

/**
 * A tree the AST types cannot state but a document boundary can still deliver: a fixed-arity node
 * carrying the wrong number of operands. The printer's no-raise contract covers it, so the cast
 * stands in for that boundary rather than weakening any production type.
 */
function malformed(value: Record<string, unknown>): ExprNode {
  return value as unknown as ExprNode;
}

const IDENTIFIERS = [
  'f_one',
  'f_total',
  'f_amount',
  'f_items',
  'f_code',
  'amount',
  'total',
  '_hidden',
  'It',
] as const;

/** The grammar's primary forms: every literal domain it spells, and the two path shapes. */
const ATOM: fc.Arbitrary<string> = fc.oneof(
  fc.integer({ min: -(2 ** 53 - 1), max: 2 ** 53 - 1 }).map((value) => String(value)),
  fc
    .tuple(fc.integer({ min: 0, max: 999_999 }), fc.integer({ min: 1, max: 999_999 }))
    .map(([whole, fraction]) => `${String(whole)}.${String(fraction)}`),
  fc.constantFrom(...IDENTIFIERS),
  fc
    .tuple(fc.constantFrom(...IDENTIFIERS), fc.constantFrom(...IDENTIFIERS))
    .map(([head, member]) => `${head}.${member}`),
  // `$it`, `$i`, `$prev` and `$next` are implicit binders `[EXPR-3.1.2]`; `[EXPR-3.1.5]` keeps
  // the sigil in the compiled path, so the printer must write it back.
  fc.constantFrom('$it.amount', '$i', '$prev.f_total'),
  fc.constantFrom(
    '"text"',
    "'single quoted'",
    '"a\\nb"',
    '"tab\\there"',
    '"cr\\rhere"',
    '"quote \\" inside"',
    '"back\\\\slash"',
    '"\\u{1F600}"',
    '"\\u{1}"',
  ),
  fc.constantFrom('true', 'false', 'null'),
  fc.constantFrom('decimal "1.5"', 'decimal "-2.25"', 'decimal "0"', 'decimal "123456789.0123"'),
  fc.constantFrom('date "2026-11-21"', 'date "2024-02-29"'),
  fc.constantFrom('instant "2026-11-21T00:00:00.000Z"'),
  fc.constant('money { "minor": "1050", "currency": "AUD", "scale": 2 }'),
);

/**
 * The grammar's compound forms with no comprehension in them. `sub` supplies every operand, so the
 * same list builds a tree whose operand positions may hold a comprehension and one whose body may
 * not: a second binder inside a comprehension body would shadow the first, which the grammar refuses.
 */
function compoundForms(sub: fc.Arbitrary<string>): fc.Arbitrary<string>[] {
  // An operand written without its own parentheses, so each form below stays unambiguous whatever
  // the sub-expression is: an atom, or a parenthesised expression.
  const operand = fc.oneof(
    ATOM,
    sub.map((value) => `(${value})`),
  );
  return [
    fc.tuple(operand, operand).map(([left, right]) => `(${left} + ${right})`),
    fc.tuple(operand, operand).map(([left, right]) => `(${left} - ${right})`),
    fc.tuple(operand, operand).map(([left, right]) => `(${left} * ${right})`),
    fc.tuple(operand, operand).map(([left, right]) => `(${left} == ${right})`),
    // `in`'s right operand must be a list rather than another comparison: `x in a != b` would be
    // the non-associative chain `[EXPR-4.1.2]` refuses, not the membership test.
    fc.tuple(operand, operand).map(([left, right]) => `(${left} in [${right}])`),
    fc.tuple(operand, operand).map(([left, right]) => `(${left} and ${right})`),
    fc.tuple(operand, operand).map(([left, right]) => `(${left} or ${right})`),
    fc.tuple(operand, operand).map(([left, right]) => `(${left} ?? ${right})`),
    fc.tuple(operand).map(([value]) => `not (${value})`),
    fc.tuple(operand).map(([value]) => `-(${value})`),
    fc.tuple(operand).map(([item]) => `[${item}]`),
    fc.tuple(operand, operand, operand).map(([a, b, c]) => `if(${a}, ${b}, ${c})`),
    fc.tuple(operand).map(([value]) => `len(${value})`),
    fc.tuple(operand).map(([value]) => `present(${value})`),
    fc.tuple(operand).map(([value]) => `is_unique(f_items, ${value})`),
  ];
}

/**
 * Forms an author writes without parentheses, so the printer has to place them back: the
 * connectives flatten, subtraction is binary and left-associative, and `not` binds above the
 * comparison it sits beside. Their operands are atoms, which stay unambiguous unwrapped.
 */
const UNPARENTHESISED: fc.Arbitrary<string>[] = [
  fc.tuple(ATOM, ATOM, ATOM).map(([a, b, c]) => `${a} and ${b} and ${c}`),
  fc.tuple(ATOM, ATOM, ATOM).map(([a, b, c]) => `${a} or ${b} or ${c}`),
  fc.tuple(ATOM, ATOM, ATOM).map(([a, b, c]) => `${a} ?? ${b} ?? ${c}`),
  fc.tuple(ATOM, ATOM, ATOM).map(([a, b, c]) => `${a} + ${b} * ${c}`),
  fc.tuple(ATOM, ATOM).map(([left, right]) => `${left} != ${right} and true`),
  fc.tuple(ATOM, ATOM).map(([left, right]) => `not ${left} == ${right}`),
];

/** Comprehension forms. The body is comprehension-free, so its binder is never shadowed. */
function comprehensionForms(body: fc.Arbitrary<string>): fc.Arbitrary<string>[] {
  return [
    fc.tuple(body, body).map(([value, filter]) => `sum(m in f_items: ${value} if ${filter})`),
    fc.tuple(body).map(([value]) => `min(m in f_items: ${value})`),
    fc.tuple(body).map(([predicate]) => `all(m in f_items: ${predicate})`),
    fc.tuple(body).map(([predicate]) => `count_where(m in f_items: ${predicate})`),
    // A nested comprehension binds a distinct element name, which `[EXPR-3.1.2]` admits; a body
    // that reused `m` would be the shadowing mistake rather than an authored form.
    fc.constant('all(m in f_items: any(o in $it.members: present(o.f_code)))'),
  ];
}

/**
 * Grammar-directed source: every sample is text a production of `[EXPR-3.1.1]` generates, so the
 * property starts at the parser and exercises the printer as its inverse rather than testing the
 * two against themselves.
 */
const EXPRESSION: fc.Arbitrary<string> = fc.letrec<{ expression: string; plain: string }>((tie) => {
  const expression = tie('expression');
  const plain = tie('plain');
  const depth = { maxDepth: 4, withCrossShrink: true };
  return {
    plain: fc.oneof(depth, ATOM, ...compoundForms(plain), ...UNPARENTHESISED),
    expression: fc.oneof(
      depth,
      ATOM,
      ...compoundForms(expression),
      ...UNPARENTHESISED,
      ...comprehensionForms(plain),
    ),
  };
}).expression;

describe('printExpr round trip', () => {
  it('re-parses to the same AST for every generated expression', () => {
    fc.assert(
      fc.property(EXPRESSION, (source) => {
        const parsed = parseExpr(source);
        expect(parsed.ok, `\`${source}\` did not parse`).toBe(true);
        if (!parsed.ok) return;
        const result = printExpr(parsed.node);
        expect(
          result.ok,
          `\`${source}\` was refused: ${result.ok ? '' : `${result.reason}: ${result.detail}`}`,
        ).toBe(true);
        if (!result.ok) return;
        expect(ast(result.source)).toEqual(parsed.node);
      }),
      { numRuns: RUNS },
    );
  });

  it('is a textual fixpoint: printing the reparsed tree is byte-identical', () => {
    fc.assert(
      fc.property(EXPRESSION, (source) => {
        const first = printExpr(ast(source));
        expect(first.ok, `\`${source}\` was refused`).toBe(true);
        if (!first.ok) return;
        const second = printExpr(ast(first.source));
        expect(second.ok, `\`${first.source}\` was refused`).toBe(true);
        if (!second.ok) return;
        expect(second.source).toBe(first.source);
      }),
      { numRuns: RUNS },
    );
  });
});

describe('printExpr canonical source', () => {
  it('keeps a nested same-kind connective nested, never flattened', () => {
    const source = printed(ast('(f_a and f_b) and f_c'));
    expect(source).toBe('(f_a and f_b) and f_c');
    const reparsed = ast(source);
    expect(reparsed.kind).toBe('and');
    if (reparsed.kind !== 'and') return;
    expect(reparsed.args).toHaveLength(2);
    expect(reparsed.args[0]?.kind).toBe('and');
  });

  it('writes a flat connective as the flat chain the parser read', () => {
    const source = printed(ast('f_a and f_b and f_c'));
    expect(source).toBe('f_a and f_b and f_c');
    const reparsed = ast(source);
    expect(reparsed.kind).toBe('and');
    if (reparsed.kind !== 'and') return;
    expect(reparsed.args).toHaveLength(3);
  });

  it('keeps the operand order of `and`, `or` and `??`', () => {
    // The law above would catch a reorder, but not report *which* freedom was taken; this pins the
    // order of a hand-built tree the parser would spell the same way.
    const node: ExprNode = { kind: 'or', args: [path('f_a'), path('f_b')] };
    expect(printed(node)).toBe('f_a or f_b');
  });

  it('pins `not` above comparison, so the two readings print differently', () => {
    // `[EXPR-4.1.3]`: `not a == b` is `(not a) == b`, so a negated comparison needs its parens.
    const negated = printed(ast('not (f_a == f_b)'));
    expect(negated).toBe('not (f_a == f_b)');
    const negatedTree = ast(negated);
    expect(negatedTree.kind).toBe('not');
    if (negatedTree.kind !== 'not') return;
    expect(negatedTree.args[0]?.kind).toBe('compare');

    const bare = printed(ast('not f_a == f_b'));
    expect(bare).toBe('not f_a == f_b');
    const bareTree = ast(bare);
    expect(bareTree.kind).toBe('compare');
    if (bareTree.kind !== 'compare') return;
    expect(bareTree.args[0]?.kind).toBe('not');
  });

  it('prints a one-argument `-` call as a call, never as a negative literal', () => {
    const negation: ExprNode = {
      kind: 'call',
      op: '-',
      args: [{ kind: 'literal', domain: 'integer', value: 1 }],
    };
    expect(printed(negation)).toBe('-(1)');
    const reparsed = ast('-(1)');
    expect(reparsed.kind).toBe('call');
    if (reparsed.kind !== 'call') return;
    expect(reparsed.op).toBe('-');
    expect(reparsed.args).toHaveLength(1);

    expect(printed(ast('-1'))).toBe('-1');
    const negative = ast('-1');
    expect(negative.kind).toBe('literal');
    if (negative.kind !== 'literal') return;
    expect(negative.domain).toBe('integer');
    expect(negative.value).toBe(-1);
  });

  it('is independent of object identity and member order', () => {
    const parsed = ast('f_a == f_b and not f_c');
    const handBuilt: ExprNode = {
      args: [
        { args: [path('f_a'), path('f_b')], op: '==', kind: 'compare' },
        { args: [path('f_c')], kind: 'not' },
      ],
      kind: 'and',
    };
    expect(handBuilt).toEqual(parsed);
    expect(printed(handBuilt)).toBe(printed(parsed));
    expect(printed(parsed)).toBe('f_a == f_b and not f_c');
  });

  it.each<readonly [string, string]>([
    ['1.5', 'decimal "1.5"'],
    ['decimal "-2.25"', 'decimal "-2.25"'],
    ['date "2026-11-21"', 'date "2026-11-21"'],
    ['instant "2026-11-21T00:00:00.000Z"', 'instant "2026-11-21T00:00:00.000Z"'],
    [
      'money { "minor": "1050", "currency": "AUD", "scale": 2 }',
      'money { "minor": "1050", "currency": "AUD", "scale": 2 }',
    ],
    ['"a\\nb\\"c\\\\d"', '"a\\nb\\"c\\\\d"'],
    ['"\\u{1}"', '"\\u{1}"'],
    ["'single quoted'", '"single quoted"'],
    ['$it.amount', '$it.amount'],
    ['member(trim(f_s), "length")', 'trim(f_s).length'],
    ['member(lookup(t_dims, [f_k]), "length")', 'lookup(t_dims, [f_k]).length'],
    ['f_box.length', 'f_box.length'],
  ])('prints %s as %s', (source, expected) => {
    expect(printed(ast(source))).toBe(expected);
  });
});

/**
 * The printer's canonical spelling is two tokens per decimal (`decimal "1.5"`), while the grammar
 * also reads one (`1.5`). The printed text therefore has to be measured against the same 4000-token
 * source budget the parser enforces: a tree inside the node budget can still need more text than
 * the budget allows, and the printer either finds a shorter spelling that reads back as the same
 * value or refuses with the budget's own reason.
 */
describe('printExpr and the printed-text budget', () => {
  function decimalList(items: number, value: string): ExprNode {
    return {
      kind: 'list',
      items: Array.from({ length: items }, () => decimalLiteral(value)),
    };
  }

  it('keeps the canonical typed spelling when the text fits, at exactly 4000 tokens', () => {
    const node = decimalList(1333, '1.5');
    const source = printed(node);
    expect(3 * 1333 + 1).toBe(4000);
    expect(source).toBe(`[${Array.from({ length: 1333 }, () => 'decimal "1.5"').join(', ')}]`);
    expect(ast(source)).toEqual(node);
    expect(printed(ast(source))).toBe(source);
  });

  it('falls back to the one-token decimal spelling when the typed form is past the budget', () => {
    const node = decimalList(1334, '1.5');
    const source = printed(node);
    expect(source).toBe(`[${Array.from({ length: 1334 }, () => '1.5').join(', ')}]`);
    expect(ast(source)).toEqual(node);
    // Byte stability: the same tree, and the reparsed tree, print to the same source.
    expect(printed(node)).toBe(source);
    expect(printed(ast(source))).toBe(source);
  });

  it('keeps the 34-significant-digit literal bound on the shorter spelling', () => {
    const wide = '1.234567890123456789012345678901234';
    expect(wide.replace('.', '')).toHaveLength(34);
    const node = decimalList(1334, wide);
    const source = printed(node);
    expect(source).toBe(`[${Array.from({ length: 1334 }, () => wide).join(', ')}]`);
    expect(ast(source)).toEqual(node);
  });

  it('refuses a value the literal bound cannot carry, with the self-check reason', () => {
    // One digit past the 34-significant-digit bound: neither spelling is a literal the parser
    // carries, so the refusal is the value's, not the budget's.
    const wide = '1.2345678901234567890123456789012345';
    const result = printExpr(decimalLiteral(wide));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('self_check_failed');
  });

  it('refuses a tree no one-token spelling can rescue, naming the budget', () => {
    // `0` is an integer without its `decimal` suffix, so this tree's shortest faithful spelling is
    // still 1334 * 3 + 1 = 4003 tokens. The refusal must say the printed text is over budget, not
    // that the printer failed its own self-check.
    const result = printExpr(decimalList(1334, '0'));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('printed_budget_exceeded');
    expect(result.detail).toContain('4000-token');
  });
});

/**
 * Every arm of the closed refusal union. `satisfies` makes a new arm a typecheck failure until it
 * has a case in the table below, so no refusal can be added without an observable refusal test.
 */
const REFUSAL_ARMS = {
  root_comprehension: true,
  singleton_connective: true,
  unsupported_literal_domain: true,
  reserved_path_segment: true,
  printed_budget_exceeded: true,
  self_check_failed: true,
} as const satisfies Record<PrintRefusal, true>;

const COMPREHENSION: ExprNode = {
  kind: 'comprehension',
  binder: { name: 'm' },
  source: path('f_items'),
  predicate: path('m.f_code'),
};

const REFUSALS: readonly (readonly [string, PrintRefusal, ExprNode])[] = [
  ['a comprehension at the root', 'root_comprehension', COMPREHENSION],
  [
    'a comprehension outside an aggregate',
    'root_comprehension',
    { kind: 'call', op: 'len', args: [COMPREHENSION] },
  ],
  [
    'a comprehension with neither a value nor a predicate',
    'self_check_failed',
    {
      kind: 'call',
      op: 'sum',
      args: [{ kind: 'comprehension', binder: { name: 'm' }, source: path('f_items') }],
    },
  ],
  ['a one-operand `and`', 'singleton_connective', { kind: 'and', args: [path('f_a')] }],
  ['a one-operand `or`', 'singleton_connective', { kind: 'or', args: [path('f_a')] }],
  ['a one-operand `??`', 'singleton_connective', { kind: 'coalesce', args: [path('f_a')] }],
  ['an empty `and`', 'singleton_connective', { kind: 'and', args: [] }],
  [
    'a media reference literal',
    'unsupported_literal_domain',
    { kind: 'literal', domain: 'media_ref', value: { mediaId: 'm_1' } },
  ],
  [
    'a signature reference literal',
    'unsupported_literal_domain',
    { kind: 'literal', domain: 'signature_ref', value: { signatureId: 's_1' } },
  ],
  [
    'a record literal',
    'unsupported_literal_domain',
    { kind: 'literal', domain: 'record', value: { amount: 1 } },
  ],
  [
    'an array literal',
    'unsupported_literal_domain',
    { kind: 'literal', domain: 'array', value: [1] },
  ],
  ['a reserved path segment', 'reserved_path_segment', path('f.and')],
  ['a reserved root path', 'reserved_path_segment', path('true.f_a')],
  [
    // `$defs.exprIdentifier` admits a reserved word, so a JSON-authored artifact can carry a
    // binder the grammar cannot read back; the printed source then fails to parse.
    'a binder named with a reserved word',
    'self_check_failed',
    {
      kind: 'call',
      op: 'sum',
      args: [
        {
          kind: 'comprehension',
          binder: { name: 'and' },
          source: path('f_items'),
          valueExpr: path('m.f_total'),
        },
      ],
    },
  ],
  [
    'a money literal that is not a money record',
    'self_check_failed',
    { kind: 'literal', domain: 'money', value: { minor: 'x' } },
  ],
  [
    // Canonical JSON cannot spell negative zero, so a printer that wrote it as `0` would emit
    // source that re-reads as a *different* value rather than the same one.
    'an integer literal of negative zero',
    'self_check_failed',
    { kind: 'literal', domain: 'integer', value: -0 },
  ],
  [
    'a three-operand `-` the writer can spell but the parser reads as a chain',
    'self_check_failed',
    { kind: 'call', op: '-', args: [path('f_a'), path('f_b'), path('f_c')] },
  ],
  [
    // The canonical typed spelling is 4003 tokens and `0` has no one-token decimal spelling, so no
    // source the parser reads back as this tree fits the budget. The refusal names the budget
    // rather than reporting the parser's token refusal as a failed self-check.
    'a tree whose canonical spelling is past the source budget',
    'printed_budget_exceeded',
    {
      kind: 'list',
      items: Array.from({ length: 1334 }, () => decimalLiteral('0')),
    },
  ],
  ['an `if` with one operand', 'self_check_failed', malformed({ kind: 'if', args: [path('f_a')] })],
  [
    'an `if` with four operands',
    'self_check_failed',
    malformed({ kind: 'if', args: [path('f_a'), path('f_b'), path('f_c'), path('f_d')] }),
  ],
  [
    'a comparison with one operand',
    'self_check_failed',
    malformed({ kind: 'compare', op: '==', args: [path('f_a')] }),
  ],
  [
    'a comparison with three operands',
    'self_check_failed',
    malformed({ kind: 'compare', op: '==', args: [path('f_a'), path('f_b'), path('f_c')] }),
  ],
  ['a `not` with no operand', 'self_check_failed', malformed({ kind: 'not', args: [] })],
  [
    'a `not` with two operands',
    'self_check_failed',
    malformed({ kind: 'not', args: [path('f_a'), path('f_b')] }),
  ],
];

describe('printExpr refusals', () => {
  it.each(REFUSALS)('refuses %s with %s', (_label, reason, node) => {
    const result = printExpr(node);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe(reason);
    expect(result.detail.length).toBeGreaterThan(0);
    // A refusal never carries source: the printer has no lossy fallback.
    expect(result).not.toHaveProperty('source');
  });
  it('has a case for every arm of the closed refusal union', () => {
    const covered = [...new Set(REFUSALS.map(([, reason]) => reason))].toSorted();
    expect(covered).toEqual(Object.keys(REFUSAL_ARMS).toSorted());
  });

  /**
   * One row per form that places a sub-expression, each wrapping a literal no source can spell. A
   * form that swallowed the nested refusal would emit a truncated `and(…, )` as though it had
   * succeeded, so every one of them is pinned rather than sampling the shared early-return idiom.
   */
  const WRAPPERS: readonly (readonly [string, (inner: ExprNode) => ExprNode])[] = [
    ['`and`', (inner) => ({ kind: 'and', args: [path('f_a'), inner] })],
    ['`or`', (inner) => ({ kind: 'or', args: [inner, path('f_a')] })],
    ['`??`', (inner) => ({ kind: 'coalesce', args: [path('f_a'), inner] })],
    ['a comparison', (inner) => ({ kind: 'compare', op: '==', args: [inner, path('f_a')] })],
    ['`not`', (inner) => ({ kind: 'not', args: [inner] })],
    ['`if`', (inner) => ({ kind: 'if', args: [path('f_flag'), inner, path('f_a')] })],
    ['a list', (inner) => ({ kind: 'list', items: [inner] })],
    ['a call argument', (inner) => ({ kind: 'call', op: 'len', args: [inner] })],
    ['a unary `-`', (inner) => ({ kind: 'call', op: '-', args: [inner] })],
    ['an arithmetic chain', (inner) => ({ kind: 'call', op: '+', args: [path('f_a'), inner] })],
    [
      'a comprehension source',
      (inner) => ({
        kind: 'call',
        op: 'sum',
        args: [
          {
            kind: 'comprehension',
            binder: { name: 'm' },
            source: inner,
            valueExpr: path('m.f_total'),
          },
        ],
      }),
    ],
    [
      'a comprehension projection',
      (inner) => ({
        kind: 'call',
        op: 'sum',
        args: [
          {
            kind: 'comprehension',
            binder: { name: 'm' },
            source: path('f_items'),
            valueExpr: inner,
          },
        ],
      }),
    ],
    [
      'a comprehension filter',
      (inner) => ({
        kind: 'call',
        op: 'sum',
        args: [
          {
            kind: 'comprehension',
            binder: { name: 'm' },
            source: path('f_items'),
            valueExpr: path('m.f_total'),
            predicate: inner,
          },
        ],
      }),
    ],
  ];

  it.each(WRAPPERS)('reports a refusal nested in %s, never a partial source', (_label, wrap) => {
    const result = printExpr(
      wrap({ kind: 'literal', domain: 'media_ref', value: { mediaId: 'm_1' } }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('unsupported_literal_domain');
    expect(result).not.toHaveProperty('source');
  });
});

/**
 * `printExpr` is an exported door: a document or a builder can hand it a hand-built tree the AST
 * types call impossible — a hole in `args`, a missing operand list, an unknown kind. The shape
 * guard runs before either walk dereferences a member, so every one of these is a tagged refusal
 * and none raises a `TypeError` out of a function documented never to raise.
 */
describe('printExpr on a malformed hand-built tree', () => {
  /** A dense-in-length array with a hole at index 0, which `map`/`every` would silently skip. */
  function sparseItems(): ExprNode[] {
    const items: ExprNode[] = [];
    items[1] = path('f_a');
    return items;
  }

  const MALFORMED: readonly (readonly [string, Record<string, unknown>])[] = [
    ['a call with a hole in its args', { kind: 'call', op: 'len', args: [undefined] }],
    ['a call with no args member', { kind: 'call', op: 'len' }],
    ['an `and` with a hole', { kind: 'and', args: [path('f_a'), undefined] }],
    ['an `or` with a hole', { kind: 'or', args: [undefined, path('f_a')] }],
    ['a `??` with a hole', { kind: 'coalesce', args: [path('f_a'), undefined] }],
    ['a comparison with a hole', { kind: 'compare', op: '==', args: [path('f_a'), undefined] }],
    ['a `not` with a hole', { kind: 'not', args: [undefined] }],
    ['an `if` with a hole', { kind: 'if', args: [path('f_a'), undefined, path('f_b')] }],
    ['a list with a sparse items array', { kind: 'list', items: sparseItems() }],
    ['an unknown node kind', { kind: 'encode' }],
    ['a literal with an unknown domain', { kind: 'literal', domain: 'encode', value: 1 }],
    ['a path with non-string text', { kind: 'path', path: 7 }],
    ['a comprehension with no binder', { kind: 'comprehension', source: path('f_items') }],
  ];

  it.each(MALFORMED)('refuses %s instead of raising', (_label, tree) => {
    const node = malformed(tree);
    expect(() => printExpr(node)).not.toThrow();
    const result = printExpr(node);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('self_check_failed');
    expect(result.detail.length).toBeGreaterThan(0);
    expect(result).not.toHaveProperty('source');
  });

  it('refuses a cyclic tree rather than spinning in the shape walk', () => {
    // The shape walk runs before the budget walk, so it carries the node bound itself.
    const node: Record<string, unknown> = { kind: 'not' };
    node['args'] = [node];
    const result = printExpr(malformed(node));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('self_check_failed');
  });

  it.each([undefined, null, [], 42, 'expression'])(
    'refuses the non-object root %s instead of raising',
    (root) => {
      const node = root as unknown as ExprNode;
      expect(() => printExpr(node)).not.toThrow();
      const result = printExpr(node);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.reason).toBe('self_check_failed');
    },
  );
});
