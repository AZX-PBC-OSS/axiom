import { describe, expect, it } from 'vitest';
import { parseExpr, printExpr } from '@azx-pbc/axiom-compiler';
import type { ExprDiagnostic, PrintRefusal } from '@azx-pbc/axiom-compiler';
import { BUILTIN_OPERATORS, EXPR_OPERATORS } from '@azx-pbc/axiom-runtime';
import type { CallOperator, ComparisonOperator, ExprNode } from '@azx-pbc/axiom-runtime';

/**
 * Is `printExpr` a faithful inverse of `parseExpr` for every node the parser accepts?
 *
 * The question is asked in both directions, and the two laws are the ones `print.ts` states:
 *
 * - `parseExpr(printExpr(ast).source)` deep-equals `ast` — the printer spells *the tree*, never a
 *   merely equivalent one, so operand order and nesting survive (`[EXPR-4.1.2]`);
 * - `printExpr(parseExpr(src).node)` is a textual fixpoint — canonical source prints to itself.
 *
 * Everything the closed grammar admits is enumerated rather than sampled: every operator of
 * `EXPR-OPERATORS` with 0..n arguments, every ordered precedence pair of `[EXPR-4.1.1]` in every
 * operand slot, the literal domains of `[EXPR-2.1.4]` at their boundaries, the string escapes of
 * `[EXPR-2.1.3]`, the implicit-binder paths of `[EXPR-3.1.5]` and the three budgets of
 * `[EXPR-3.1.4]`/`[EXPR-17.1.1]`.
 *
 * A refusal is not a failure by itself — a tree with no source form (a comprehension at the root, a
 * `media_ref` literal, a reserved path segment, a singleton connective) must come back refused, and
 * those cases live in `print-expr.test.ts`. Here a refusal is only a finding when the tree *was*
 * produced by a parse of source inside the budgets, because then the printer is refusing text the
 * author already wrote.
 */

const MAX_SOURCE_TOKENS = 4000;
const MAX_AST_NODES = 4000;
const MAX_AST_DEPTH = 32;

/* -------------------------------------------------------------------------------------------- */
/* Builders: one per node kind, so every table below reads as the AST it builds.                  */
/* -------------------------------------------------------------------------------------------- */

function path(value: string): ExprNode {
  return { kind: 'path', path: value };
}

function integer(value: number): ExprNode {
  return { kind: 'literal', domain: 'integer', value };
}

function decimal(value: string): ExprNode {
  return { kind: 'literal', domain: 'decimal', value };
}

function text(value: string): ExprNode {
  return { kind: 'literal', domain: 'string', value };
}

function boolean(value: boolean): ExprNode {
  return { kind: 'literal', domain: 'boolean', value };
}

function nullLiteral(): ExprNode {
  return { kind: 'literal', domain: 'null', value: null };
}

function date(value: string): ExprNode {
  return { kind: 'literal', domain: 'date', value };
}

function instant(value: string): ExprNode {
  return { kind: 'literal', domain: 'instant', value };
}

function money(minor: string, currency: string, scale: number): ExprNode {
  return { kind: 'literal', domain: 'money', value: { minor, currency, scale } };
}

function list(items: readonly ExprNode[]): ExprNode {
  return { kind: 'list', items };
}

function not(operand: ExprNode): ExprNode {
  return { kind: 'not', args: [operand] };
}

function negate(operand: ExprNode): ExprNode {
  return call('-', [operand]);
}

function call(op: CallOperator, args: readonly ExprNode[]): ExprNode {
  return { kind: 'call', op, args };
}

function compare(op: ComparisonOperator, left: ExprNode, right: ExprNode): ExprNode {
  return { kind: 'compare', op, args: [left, right] };
}

function connect(kind: 'and' | 'or' | 'coalesce', args: readonly ExprNode[]): ExprNode {
  return { kind, args };
}

function conditional(condition: ExprNode, thenExpr: ExprNode, elseExpr: ExprNode): ExprNode {
  return { kind: 'if', args: [condition, thenExpr, elseExpr] };
}

/** A comprehension node; `exactOptionalPropertyTypes` keeps an absent body out of the object. */
function comprehension(
  binder: string,
  source: ExprNode,
  body: { readonly valueExpr?: ExprNode; readonly predicate?: ExprNode },
): ExprNode {
  return {
    kind: 'comprehension',
    binder: { name: binder },
    source,
    ...(body.valueExpr === undefined ? {} : { valueExpr: body.valueExpr }),
    ...(body.predicate === undefined ? {} : { predicate: body.predicate }),
  };
}

/* -------------------------------------------------------------------------------------------- */
/* The two laws, as functions, so every table below asserts the same thing.                       */
/* -------------------------------------------------------------------------------------------- */

function parseOrThrow(source: string): ExprNode {
  const parsed = parseExpr(source);
  if (!parsed.ok) {
    throw new Error(
      `\`${source}\` did not parse: ${parsed.diagnostics.map((entry) => entry.detail).join(' | ')}`,
    );
  }
  return parsed.node;
}

function printOrThrow(node: ExprNode): string {
  const result = printExpr(node);
  if (!result.ok) {
    throw new Error(`the printer refused: ${result.reason}: ${result.detail}`);
  }
  return result.source;
}

/** Law 1: the printed source reads back as *this* tree, and returns the source it asserted. */
function expectInverse(node: ExprNode): string {
  const source = printOrThrow(node);
  expect(parseOrThrow(source), `\`${source}\` did not read back as its own tree`).toEqual(node);
  return source;
}

/** Law 2: the printer is a textual fixpoint on the tree of an accepted source. */
function expectFixpoint(source: string): string {
  const first = printOrThrow(parseOrThrow(source));
  const second = printOrThrow(parseOrThrow(first));
  expect(second, `\`${first}\` printed differently on a second pass`).toBe(first);
  return first;
}

/** The parser's refusal of `source`, for the cases whose finding is that it does not parse. */
function parseRefusal(source: string): readonly ExprDiagnostic[] {
  const parsed = parseExpr(source);
  expect(parsed.ok, `\`${source}\` parsed, but the case is a refusal`).toBe(false);
  return parsed.ok ? [] : parsed.diagnostics;
}

/** The printer's refusal of `node`, reporting why so an unexpected reason is visible. */
function printRefusal(node: ExprNode): { readonly reason: PrintRefusal; readonly detail: string } {
  const result = printExpr(node);
  expect(result.ok, `the printer emitted \`${result.ok ? result.source : ''}\``).toBe(false);
  return result.ok ? { reason: 'self_check_failed', detail: '' } : result;
}

/**
 * Node count of a tree, by the same iterative walk the budget uses. Kept here so a budget case
 * states the number it is about instead of trusting a comment.
 */
function nodeCount(node: ExprNode): number {
  const stack: ExprNode[] = [node];
  let count = 0;
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) break;
    count += 1;
    switch (current.kind) {
      case 'literal':
      case 'path':
        break;
      case 'list':
        stack.push(...current.items);
        break;
      case 'comprehension':
        stack.push(current.source);
        if (current.valueExpr !== undefined) stack.push(current.valueExpr);
        if (current.predicate !== undefined) stack.push(current.predicate);
        break;
      default:
        stack.push(...current.args);
        break;
    }
  }
  return count;
}

/* -------------------------------------------------------------------------------------------- */
/* Canonical source: the printer's own spelling, which must come back byte for byte.              */
/* -------------------------------------------------------------------------------------------- */

/**
 * Sources already in the printer's canonical spelling. Every row asserts all three: the tree reads
 * back, the text is a fixpoint, and the first pass reproduces the input byte for byte. The rows are
 * deliberately drawn from every production of `[EXPR-3.1.1]`.
 */
const CANONICAL: readonly string[] = [
  // primary: literals of every domain, paths of both shapes
  'f_a',
  'f_a.b.c',
  '2',
  '0',
  '-1',
  String.raw`"plain"`,
  String.raw`"a\nb"`,
  'true',
  'false',
  'null',
  'decimal "0"',
  'decimal "1.5"',
  'decimal "-2.25"',
  'date "2026-11-21"',
  'date "2024-02-29"',
  'instant "2026-11-21T00:00:00.000Z"',
  'money { "minor": "0", "currency": "AUD", "scale": 0 }',
  'money { "minor": "-105000", "currency": "USD", "scale": 6 }',
  // `[EXPR-3.1.5]`: the `$` sigil is part of the compiled path
  '$it',
  '$it.amount',
  '$i',
  '$prev.f_total',
  '$next.f_total',
  // lists
  '[]',
  '[f_a, f_b]',
  '[[f_a], []]',
  // every comparison operator, `in` included
  'f_a == f_b',
  'f_a != f_b',
  'f_a < f_b',
  'f_a <= f_b',
  'f_a > f_b',
  'f_a >= f_b',
  'f_a in [f_b, f_c]',
  // arithmetic, at every arity and each associativity the AST can carry
  'f_a + f_b',
  'f_a - f_b',
  'f_a * f_b',
  'f_a / f_b',
  'f_a / f_b / f_c',
  'f_a / (f_b / f_c)',
  'f_a * f_b / f_c',
  '(f_a / f_b) * f_c',
  'f_a / (f_b * f_c)',
  'f_a + f_b + f_c',
  'f_a * f_b * f_c',
  'f_a + f_b * f_c',
  '(f_a + f_b) * f_c',
  'f_a * (f_b + f_c)',
  'f_a - f_b - f_c',
  'f_a - (f_b - f_c)',
  '(f_a - f_b) + f_c',
  'f_a + (f_b - f_c)',
  // unary minus, including the literal that folds and the call that must not fold
  '-f_a',
  '-(1)',
  '-(-1)',
  '--f_a',
  '-not f_a',
  // `not`, `[EXPR-4.1.3]`: the two readings of `not` beside a comparison are different trees
  'not f_a',
  'not not f_a',
  'not -f_a',
  'not (f_a == f_b)',
  'not f_a == f_b',
  'not (f_a and f_b)',
  // the connectives: flat chains and the nesting the parser would otherwise flatten
  'f_a and f_b',
  'f_a and f_b and f_c',
  '(f_a and f_b) and f_c',
  'f_a and (f_b and f_c)',
  'f_a or f_b',
  'f_a or f_b or f_c',
  'f_a ?? f_b',
  'f_a ?? f_b ?? f_c',
  '(f_a ?? f_b) ?? f_c',
  'f_a ?? (f_b ?? f_c)',
  '(f_a or f_b) and f_c',
  'f_a and (f_b or f_c)',
  'f_a or f_b ?? f_c',
  'f_a ?? f_b or f_c',
  '(f_a ?? f_b) or f_c',
  // the conditional form
  'if(f_a, f_b, f_c)',
  'if(f_a, if(f_b, f_c, f_d), f_e)',
  // calls at 0, 1 and n arguments
  'len()',
  'len(f_items)',
  'is_unique(f_items, f_a)',
  'round(f_total, 2)',
  // comprehensions: predicate and projection bodies, with and without a filter
  'all(m in f_items: present(m.f_code))',
  'any(m in f_items: m.f_flag)',
  'count_where(m in f_items: true)',
  'sum(m in f_items: m.f_total)',
  'sum(m in f_items: m.f_total)',
  'min(m in f_items: m.f_total)',
  'max(m in f_items: m.f_total)',
  'sum(m in f_items: m.f_total if m.f_points > 0)',
  // a comprehension inside a comprehension's source, `[EXPR-3.1.2]` admits it through an aggregate
  'all(m in sum(x in f_items: x): m > 0)',
  'all(m in f_items: any(o in $it.members: present(o.f_code)))',
  '$it.amount == decimal "0"',
];

describe('canonical source prints to itself, byte for byte', () => {
  it.each(CANONICAL.map((source) => [source]))('reproduces %s', (source) => {
    const node = parseOrThrow(source);
    const printed = printOrThrow(node);
    expect(printed, `\`${source}\` is not the printer's canonical spelling`).toBe(source);
    expect(parseOrThrow(printed), 'the canonical text read back as a different tree').toEqual(node);
    // and the fixpoint law, which a canonical spelling must also satisfy
    expectFixpoint(source);
  });
});

/**
 * Source the language accepts but the printer canonicalises: an untyped decimal becomes the typed
 * literal `[EXPR-2.1.4]` requires, a single-quoted string becomes double-quoted, and a parenthesised
 * operand the parser drops is gone. These must still be fixpoints — the *first* pass may differ from
 * the author's text, the second may not.
 */
const CANONICALISED: readonly (readonly [string, string])[] = [
  ['1.5', 'decimal "1.5"'],
  ['-1.5', 'decimal "-1.5"'],
  ['1.50', 'decimal "1.5"'],
  ['0.0', 'decimal "0"'],
  ["'single quoted'", '"single quoted"'],
  ['"\\u{1F600}"', `"${String.fromCodePoint(0x1f600)}"`],
  ['"\\u{10FFFF}"', `"${String.fromCodePoint(0x10ffff)}"`],
  ['"\\u{2028}"', `"${String.fromCodePoint(0x2028)}"`],
  ['- -f_a', '--f_a'],
  ['(f_a)', 'f_a'],
  ['((f_a + f_b))', 'f_a + f_b'],
  ['not (not f_a)', 'not not f_a'],
  [
    'sum(m in f_items: m.f_total if (m.f_points > 0))',
    'sum(m in f_items: m.f_total if m.f_points > 0)',
  ],
];

describe('accepted source canonicalises to its own fixpoint', () => {
  it.each(CANONICALISED)('prints %s as %s', (source, expected) => {
    const node = parseOrThrow(source);
    expect(printOrThrow(node)).toBe(expected);
    expect(parseOrThrow(expected)).toEqual(node);
    expectFixpoint(source);
  });
});

/* -------------------------------------------------------------------------------------------- */
/* Every operator the runtime declares.                                                          */
/* -------------------------------------------------------------------------------------------- */

const COMPARISON_CASES: readonly (readonly [ComparisonOperator, string])[] = [
  ['==', 'f_a == f_b'],
  ['!=', 'f_a != f_b'],
  ['<', 'f_a < f_b'],
  ['<=', 'f_a <= f_b'],
  ['>', 'f_a > f_b'],
  ['>=', 'f_a >= f_b'],
  ['in', 'f_a in [f_b]'],
];

const ARITHMETIC_CASES: readonly (readonly [CallOperator, string])[] = [
  ['+', 'f_a + f_b'],
  ['-', 'f_a - f_b'],
  ['*', 'f_a * f_b'],
  ['/', 'f_a / f_b'],
  ['%', 'f_a % f_b'],
  ['//', 'f_a // f_b'],
];

describe('every operator of the closed set round-trips', () => {
  it('covers every name in EXPR_OPERATORS', () => {
    // A name added to the runtime's tuple is a case missing here until this table grows: the
    // drift gate for "every operator" is the runtime's own list, not a list retyped in a test.
    const covered = [
      ...COMPARISON_CASES.map(([op]) => op),
      ...ARITHMETIC_CASES.map(([op]) => op),
      ...BUILTIN_OPERATORS,
    ];
    expect(covered.toSorted()).toEqual([...EXPR_OPERATORS].toSorted());
  });

  it.each(COMPARISON_CASES)('prints %s as an infix comparison', (op, source) => {
    const node = compare(op, path('f_a'), op === 'in' ? list([path('f_b')]) : path('f_b'));
    expect(expectInverse(node)).toBe(source);
    expect(parseOrThrow(source)).toMatchObject({ kind: 'compare', op });
  });

  it.each(ARITHMETIC_CASES)('prints %s as an infix arithmetic call', (op, source) => {
    const node = call(op, [path('f_a'), path('f_b')]);
    expect(expectInverse(node)).toBe(source);
    expect(parseOrThrow(source)).toMatchObject({ kind: 'call', op });
  });

  it('prints `in` only as the comparison it is, never as a call', () => {
    // `in` is infix-only (`[EXPR-7.1.1]`), so the printer must not spell `in(...)`.
    expect(expectInverse(compare('in', path('f_a'), list([path('f_b')])))).toBe('f_a in [f_b]');
    expect(parseRefusal('in(f_a, f_b)')[0]?.code).toBe('UNKNOWN_IDENTIFIER');
  });
});

/* -------------------------------------------------------------------------------------------- */
/* Every ordered precedence pair, in every operand slot of `[EXPR-4.1.1]`.                        */
/* -------------------------------------------------------------------------------------------- */

type Child = ExprNode;
type Slot = (child: Child) => ExprNode;

/** One complete, spellable node per form. `and`, `or` and `??` need two operands to exist at all. */
const FORMS: readonly (readonly [string, () => ExprNode])[] = [
  ['integer', () => integer(7)],
  ['negative integer', () => integer(-7)],
  ['decimal', () => decimal('1.5')],
  ['negative decimal', () => decimal('-1.5')],
  ['string', () => text('x')],
  ['boolean', () => boolean(true)],
  ['null', () => nullLiteral()],
  ['date', () => date('2026-11-21')],
  ['instant', () => instant('2026-11-21T00:00:00.000Z')],
  ['money', () => money('1050', 'AUD', 2)],
  ['path', () => path('f_a')],
  ['$it path', () => path('$it.f_a')],
  ['list', () => list([path('f_a'), integer(1)])],
  ['empty list', () => list([])],
  ['not', () => not(path('f_a'))],
  ['unary -', () => negate(path('f_a'))],
  ['binary +', () => call('+', [path('f_a'), path('f_b')])],
  ['n-ary +', () => call('+', [path('f_a'), path('f_b'), path('f_c')])],
  ['binary -', () => call('-', [path('f_a'), path('f_b')])],
  ['*', () => call('*', [path('f_a'), path('f_b')])],
  ['/', () => call('/', [path('f_a'), path('f_b')])],
  ['==', () => compare('==', path('f_a'), path('f_b'))],
  ['in', () => compare('in', path('f_a'), list([path('f_b')]))],
  ['and', () => connect('and', [path('f_a'), path('f_b')])],
  ['or', () => connect('or', [path('f_a'), path('f_b')])],
  ['??', () => connect('coalesce', [path('f_a'), path('f_b')])],
  ['if', () => conditional(path('f_a'), path('f_b'), path('f_c'))],
  ['call with 1 argument', () => call('len', [path('f_items')])],
  ['call with 2 arguments', () => call('is_unique', [path('f_items'), path('f_a')])],
];

/** Every position of `[EXPR-3.1.1]` that holds a sub-expression, including each slot of a chain. */
const SLOTS: readonly (readonly [string, Slot])[] = [
  ['not operand', (child) => not(child)],
  ['unary - operand', (child) => negate(child)],
  ['+ left', (child) => call('+', [child, path('f_b')])],
  ['+ right', (child) => call('+', [path('f_a'), child])],
  ['+ middle of three', (child) => call('+', [path('f_a'), child, path('f_c')])],
  ['- left', (child) => call('-', [child, path('f_b')])],
  ['- right', (child) => call('-', [path('f_a'), child])],
  ['* left', (child) => call('*', [child, path('f_b')])],
  ['* right', (child) => call('*', [path('f_a'), child])],
  ['* middle of three', (child) => call('*', [path('f_a'), child, path('f_c')])],
  ['/ left', (child) => call('/', [child, path('f_b')])],
  ['/ right', (child) => call('/', [path('f_a'), child])],
  ['== left', (child) => compare('==', child, path('f_b'))],
  ['== right', (child) => compare('==', path('f_a'), child)],
  ['in left', (child) => compare('in', child, path('f_items'))],
  ['in right', (child) => compare('in', path('f_a'), child)],
  ['and left', (child) => connect('and', [child, path('f_b')])],
  ['and right', (child) => connect('and', [path('f_a'), child])],
  ['and middle of three', (child) => connect('and', [path('f_a'), child, path('f_c')])],
  ['or left', (child) => connect('or', [child, path('f_b')])],
  ['or right', (child) => connect('or', [path('f_a'), child])],
  ['or middle of three', (child) => connect('or', [path('f_a'), child, path('f_c')])],
  ['?? left', (child) => connect('coalesce', [child, path('f_b')])],
  ['?? right', (child) => connect('coalesce', [path('f_a'), child])],
  ['?? middle of three', (child) => connect('coalesce', [path('f_a'), child, path('f_c')])],
  ['if condition', (child) => conditional(child, path('f_b'), path('f_c'))],
  ['if then', (child) => conditional(path('f_a'), child, path('f_c'))],
  ['if else', (child) => conditional(path('f_a'), path('f_b'), child)],
  ['list first item', (child) => list([child, path('f_b')])],
  ['list middle item', (child) => list([path('f_a'), child, path('f_b')])],
  ['call argument', (child) => call('len', [child])],
  ['call second argument', (child) => call('is_unique', [path('f_a'), child])],
  [
    'comprehension source',
    (child) => call('sum', [comprehension('m', child, { valueExpr: path('m.f_total') })]),
  ],
  [
    'comprehension projection',
    (child) => call('sum', [comprehension('m', path('f_items'), { valueExpr: child })]),
  ],
  [
    'comprehension filter',
    (child) =>
      call('sum', [
        comprehension('m', path('f_items'), { valueExpr: path('m.f_total'), predicate: child }),
      ]),
  ],
  [
    'predicate comprehension body',
    (child) => call('all', [comprehension('m', path('f_items'), { predicate: child })]),
  ],
];

describe('every precedence pair reads back as the tree it came from', () => {
  const cases = SLOTS.flatMap(([slotLabel, slot]) =>
    FORMS.map(([formLabel, make]) => [`${formLabel} in ${slotLabel}`, slot, make] as const),
  );

  it.each(cases)('places %s', (_label, slot, make) => {
    const node = slot(make());
    const source = expectInverse(node);
    // and the printed text is a fixpoint of the printer, so the placement is stable
    expect(printOrThrow(parseOrThrow(source))).toBe(source);
  });

  it('has a slot for every operand position the grammar defines', () => {
    // The count *is* the enumeration: a slot silently dropped from the table fails here rather
    // than reducing coverage invisibly. 26 slots are the operand positions of the eight rungs of
    // `[EXPR-4.1.1]` (each side of every binary form, each middle of an n-ary chain, the three
    // `if` operands and the two list positions), and 10 are call and comprehension placements.
    expect(SLOTS).toHaveLength(36);
    expect(FORMS).toHaveLength(29);
  });
});

/* -------------------------------------------------------------------------------------------- */
/* Unary minus: the fold boundary, and the operand the parser reads differently from the call.    */
/* -------------------------------------------------------------------------------------------- */

describe('unary minus', () => {
  it('keeps `-(1)` a call of one argument instead of folding into the literal', () => {
    // `[EXPR-3.1.1]`'s `unary = "-" unary` folds `-` before an integer or decimal token into a
    // negative literal, so only the parenthesised spelling preserves the call node.
    const node = negate(integer(1));
    expect(expectInverse(node)).toBe('-(1)');
    expect(parseOrThrow('-(1)')).toMatchObject({ kind: 'call', op: '-' });
    expect(parseOrThrow('-1')).toMatchObject({ kind: 'literal', domain: 'integer', value: -1 });
  });

  it('keeps `-(-1)` a call over the negative literal, not a double negation of text', () => {
    expect(expectInverse(negate(integer(-1)))).toBe('-(-1)');
    expect(expectInverse(negate(decimal('-1.5')))).toBe('-(decimal "-1.5")');
    expect(expectInverse(negate(decimal('1.5')))).toBe('-(decimal "1.5")');
  });

  it.each([
    ['integer', () => negate(integer(0))],
    ['decimal zero', () => negate(decimal('0'))],
    ['string', () => negate(text('x'))],
    ['boolean', () => negate(boolean(false))],
    ['null', () => negate(nullLiteral())],
    ['date', () => negate(date('2026-11-21'))],
    ['instant', () => negate(instant('2026-11-21T00:00:00.000Z'))],
    ['money', () => negate(money('1050', 'AUD', 2))],
    ['path', () => negate(path('f_a'))],
    ['$it path', () => negate(path('$it.f_a'))],
    ['list', () => negate(list([path('f_a')]))],
    ['not', () => negate(not(path('f_a')))],
    ['negation', () => negate(negate(path('f_a')))],
    ['sum', () => negate(call('+', [path('f_a'), path('f_b')]))],
    ['product', () => negate(call('*', [path('f_a'), path('f_b')]))],
    ['comparison', () => negate(compare('==', path('f_a'), path('f_b')))],
    ['conjunction', () => negate(connect('and', [path('f_a'), path('f_b')]))],
    ['conditional', () => negate(conditional(path('f_a'), path('f_b'), path('f_c')))],
    ['call', () => negate(call('len', [path('f_items')]))],
  ] as const)('round-trips over a %s operand', (_label, make) => {
    const source = expectInverse(make());
    expect(printOrThrow(parseOrThrow(source))).toBe(source);
  });

  it('never prints a negative zero literal', () => {
    // Canonical JSON cannot spell `-0`, so a printer that wrote `0` would emit source reading back
    // as a *different value*; the refusal is the only faithful answer.
    expect(printRefusal(integer(-0)).reason).toBe('self_check_failed');
    expect(printRefusal(decimal('-0')).reason).toBe('self_check_failed');
  });
});

describe('not', () => {
  it.each([
    ['integer', () => not(integer(1))],
    ['decimal', () => not(decimal('1.5'))],
    ['string', () => not(text('x'))],
    ['boolean', () => not(boolean(true))],
    ['null', () => not(nullLiteral())],
    ['date', () => not(date('2026-11-21'))],
    ['money', () => not(money('1050', 'AUD', 2))],
    ['path', () => not(path('f_a'))],
    ['$it path', () => not(path('$it.f_a'))],
    ['list', () => not(list([path('f_a')]))],
    ['not', () => not(not(path('f_a')))],
    ['negation', () => not(negate(path('f_a')))],
    ['sum', () => not(call('+', [path('f_a'), path('f_b')]))],
    ['product', () => not(call('*', [path('f_a'), path('f_b')]))],
    ['comparison', () => not(compare('==', path('f_a'), path('f_b')))],
    ['membership', () => not(compare('in', path('f_a'), list([path('f_b')])))],
    ['conjunction', () => not(connect('and', [path('f_a'), path('f_b')]))],
    ['disjunction', () => not(connect('or', [path('f_a'), path('f_b')]))],
    ['coalesce', () => not(connect('coalesce', [path('f_a'), path('f_b')]))],
    ['conditional', () => not(conditional(path('f_a'), path('f_b'), path('f_c')))],
    ['call', () => not(call('present', [path('f_a')]))],
  ] as const)('round-trips over a %s operand', (_label, make) => {
    const source = expectInverse(make());
    expect(printOrThrow(parseOrThrow(source))).toBe(source);
  });

  it('distinguishes `(not a) == b` from `not (a == b)`, `[EXPR-4.1.3]`', () => {
    // The two readings are different trees, and a printer that emitted one for the other would be
    // silently changing the rule's meaning rather than merely its text.
    const outer = not(compare('==', path('f_a'), path('f_b')));
    const inner = compare('==', not(path('f_a')), path('f_b'));
    expect(expectInverse(outer)).toBe('not (f_a == f_b)');
    expect(expectInverse(inner)).toBe('not f_a == f_b');
    expect(parseOrThrow('not (f_a == f_b)')).toEqual(outer);
    expect(parseOrThrow('not f_a == f_b')).toEqual(inner);
  });
});

describe('in', () => {
  it.each([
    ['list right operand', () => compare('in', path('f_a'), list([path('f_b')]))],
    ['empty list right operand', () => compare('in', path('f_a'), list([]))],
    ['path right operand', () => compare('in', path('f_a'), path('f_items'))],
    ['call right operand', () => compare('in', path('f_a'), call('len', [path('f_items')]))],
    ['sum right operand', () => compare('in', path('f_a'), call('+', [path('f_a'), path('f_b')]))],
    ['not left operand', () => compare('in', not(path('f_a')), path('f_items'))],
    ['negation left operand', () => compare('in', negate(path('f_a')), path('f_items'))],
    [
      'conditional right operand',
      () => compare('in', path('f_a'), conditional(path('f_b'), list([path('f_a')]), list([]))),
    ],
    ['$it left operand', () => compare('in', path('$it'), path('f_items'))],
    ['nested list right operand', () => compare('in', path('f_a'), list([list([path('f_b')])]))],
  ] as const)('round-trips with a %s', (_label, make) => {
    const source = expectInverse(make());
    expect(printOrThrow(parseOrThrow(source))).toBe(source);
  });

  it('binds tighter than `and`/`or`/`??` and no tighter than a comparison operand', () => {
    // `[EXPR-4.1.1]`: comparison (with `in`) sits below `+`/`*` and above `and`.
    expect(
      expectInverse(connect('and', [compare('in', path('f_a'), list([path('f_b')])), path('f_c')])),
    ).toBe('f_a in [f_b] and f_c');
    expect(
      expectInverse(connect('or', [path('f_a'), compare('in', path('f_b'), list([path('f_a')]))])),
    ).toBe('f_a or f_b in [f_a]');
    expect(
      expectInverse(
        connect('coalesce', [compare('in', path('f_a'), list([path('f_b')])), path('f_c')]),
      ),
    ).toBe('f_a in [f_b] ?? f_c');
    expect(
      expectInverse(compare('in', call('+', [path('f_a'), path('f_b')]), list([path('f_c')]))),
    ).toBe('f_a + f_b in [f_c]');
    expect(expectInverse(compare('in', path('f_a'), call('*', [path('f_b'), path('f_c')])))).toBe(
      'f_a in f_b * f_c',
    );
  });

  it('refuses the chained comparison, `[EXPR-4.1.2]`', () => {
    expect(parseRefusal('f_a in [f_b] in [f_c]')[0]?.code).toBe('EXPR_PARSE_ERROR');
  });
});

/* -------------------------------------------------------------------------------------------- */
/* n-ary connectives: every arity the parser can produce, flat and nested.                        */
/* -------------------------------------------------------------------------------------------- */

describe('n-ary and/or/coalesce', () => {
  it.each(['and', 'or', 'coalesce'] as const)('preserves every arity and nesting of %s', (kind) => {
    const text = kind === 'coalesce' ? '??' : kind;
    for (let arity = 2; arity <= 6; arity += 1) {
      const args = Array.from({ length: arity }, (_unused, index) => path(`f_${String(index)}`));
      const flat = connect(kind, args);
      expect(expectInverse(flat)).toBe(
        args.map((arg) => (arg.kind === 'path' ? arg.path : '')).join(` ${text} `),
      );
      // the source spelling of the flat chain is a fixpoint, and it re-reads as the flat chain
      const reparsed = parseOrThrow(printOrThrow(flat));
      expect(reparsed.kind).toBe(kind);
      if (reparsed.kind === kind) expect(reparsed.args).toHaveLength(arity);
    }
  });

  it.each(['and', 'or', 'coalesce'] as const)(
    'keeps a nested %s nested, on either side',
    (kind) => {
      const text = kind === 'coalesce' ? '??' : kind;
      const leftInner = connect(kind, [path('f_a'), path('f_b')]);
      const rightInner = connect(kind, [path('f_b'), path('f_c')]);
      const leftNested = connect(kind, [leftInner, path('f_c')]);
      const rightNested = connect(kind, [path('f_a'), rightInner]);
      expect(expectInverse(leftNested)).toBe(`(f_a ${text} f_b) ${text} f_c`);
      expect(expectInverse(rightNested)).toBe(`f_a ${text} (f_b ${text} f_c)`);
      // the flattening the printer must prevent: `f_a and f_b and f_c` is a three-operand node
      const flattened = parseOrThrow(`f_a ${text} f_b ${text} f_c`);
      expect(flattened.kind).toBe(kind);
      if (flattened.kind === kind) expect(flattened.args).toHaveLength(3);
    },
  );

  it('keeps a mixed nesting of the three connectives', () => {
    const mixed = connect('and', [
      connect('or', [path('f_a'), connect('coalesce', [path('f_b'), path('f_c')])]),
      path('f_d'),
    ]);
    expect(expectInverse(mixed)).toBe('(f_a or (f_b ?? f_c)) and f_d');
  });

  it.each([
    ['and', { kind: 'and', args: [path('f_a')] } as ExprNode],
    ['or', { kind: 'or', args: [] } as ExprNode],
    ['coalesce', { kind: 'coalesce', args: [path('f_a')] } as ExprNode],
  ] as const)('refuses a %s the grammar has no form for', (_label, node) => {
    expect(printRefusal(node).reason).toBe('singleton_connective');
  });
});

/* -------------------------------------------------------------------------------------------- */
/* Calls at 0..n arguments: every built-in, at every arity, plus the aggregate placements.        */
/* -------------------------------------------------------------------------------------------- */

describe('calls with 0..n arguments', () => {
  const atoms = [path('f_a'), path('f_b'), path('f_c'), integer(1)] as const;
  const arities = [0, 1, 2, 3, 4] as const;
  const cases = BUILTIN_OPERATORS.flatMap((op) =>
    arities.map((arity) => [`${op}/${String(arity)}`, op, arity] as const),
  );

  it.each(cases)('round-trips %s', (_label, op, arity) => {
    const args = atoms.slice(0, arity);
    const node = call(op, args);
    const source = expectInverse(node);
    expect(parseOrThrow(source)).toMatchObject({ kind: 'call', op });
    expectFixpoint(source);
  });

  it('prints a zero-argument call with no space before the parenthesis', () => {
    expect(expectInverse(call('len', []))).toBe('len()');
  });

  it('spells every aggregate comprehension as the one body form its op folds', () => {
    const items = path('f_items');
    const projection = (op: CallOperator) =>
      call(op, [comprehension('m', items, { valueExpr: path('m.f_total') })]);
    const predicate = (op: CallOperator) =>
      call(op, [comprehension('m', items, { predicate: path('m.f_flag') })]);
    for (const op of ['sum', 'sum', 'min', 'max'] as const) {
      expect(expectInverse(projection(op))).toBe(`${op}(m in f_items: m.f_total)`);
    }
    for (const op of ['all', 'any', 'count_where'] as const) {
      expect(expectInverse(predicate(op))).toBe(`${op}(m in f_items: m.f_flag)`);
    }
    // a projection with a filter is the only shape that carries an `if` clause
    expect(
      expectInverse(
        call('sum', [
          comprehension('m', items, {
            valueExpr: path('m.f_total'),
            predicate: compare('>', path('m.f_points'), integer(0)),
          }),
        ]),
      ),
    ).toBe('sum(m in f_items: m.f_total if m.f_points > 0)');
  });

  it('keeps a comprehension in a non-aggregate call refused', () => {
    const node = call('len', [
      comprehension('m', path('f_items'), { predicate: path('m.f_flag') }),
    ]);
    expect(printRefusal(node).reason).toBe('root_comprehension');
    expect(parseRefusal('len(m in f_items: m.f_flag)')[0]?.code).toBe('EXPR_PARSE_ERROR');
  });

  it('keeps a projection on a predicate aggregate refused, since no source states it', () => {
    // The metaschema admits `valueExpr` on any comprehension; only the aggregate's op decides which
    // body the grammar reads, so this tree is constructible and unspellable.
    const node = call('all', [
      comprehension('m', path('f_items'), {
        valueExpr: path('f_a'),
        predicate: path('m.f_flag'),
      }),
    ]);
    expect(printRefusal(node).reason).toBe('self_check_failed');
  });
});

/* -------------------------------------------------------------------------------------------- */
/* String literals: `[EXPR-2.1.3]`'s escape set, both quotes, and the canonical spelling.         */
/* -------------------------------------------------------------------------------------------- */

const STRINGS: readonly (readonly [string, string])[] = [
  // already canonical
  [String.raw`"plain"`, String.raw`"plain"`],
  [String.raw`""`, String.raw`""`],
  [String.raw`"a\nb"`, String.raw`"a\nb"`],
  [String.raw`"tab\there"`, String.raw`"tab\there"`],
  [String.raw`"cr\rhere"`, String.raw`"cr\rhere"`],
  [String.raw`"quote \" inside"`, String.raw`"quote \" inside"`],
  [String.raw`"back\\slash"`, String.raw`"back\\slash"`],
  [String.raw`"\u{0}"`, String.raw`"\u{0}"`],
  [String.raw`"\u{1}"`, String.raw`"\u{1}"`],
  [String.raw`"\u{1f}"`, String.raw`"\u{1f}"`],
  [String.raw`"\u{7f}"`, String.raw`"\u{7f}"`],
  // the same value written with the other quote, or with an escape the printer drops
  [String.raw`'plain'`, String.raw`"plain"`],
  [String.raw`'a\nb'`, String.raw`"a\nb"`],
  [String.raw`'it\'s'`, `"it's"`],
  [`"it's"`, `"it's"`],
  [String.raw`"\\u{1}"`, String.raw`"\\u{1}"`],
  // text that happens to look like the grammar
  [`"a, b)(:$it"`, `"a, b)(:$it"`],
  [`"not f_a"`, `"not f_a"`],
  [String.raw`"\u{1F600}"`, `"${String.fromCodePoint(0x1f600)}"`],
  [String.raw`"\u{10FFFF}"`, `"${String.fromCodePoint(0x10ffff)}"`],
  [String.raw`"\u{2028}"`, `"${String.fromCodePoint(0x2028)}"`],
];

describe('string literals', () => {
  it.each(STRINGS)('prints %s as %s', (source, expected) => {
    const node = parseOrThrow(source);
    expect(printOrThrow(node)).toBe(expected);
    expect(parseOrThrow(expected)).toEqual(node);
    expectFixpoint(source);
  });

  it.each([
    [String.raw`"\q"`, 'an unsupported escape'],
    [String.raw`"\u"`, 'a unicode escape without its brace'],
    [String.raw`"\u{}"`, 'an empty unicode escape'],
    [String.raw`"\u{1234567}"`, 'a unicode escape wider than six digits'],
    [String.raw`"\u{d800}"`, 'a lone surrogate escape'],
    [String.raw`"\u{dfff}"`, 'the last lone surrogate escape'],
    ['"abc', 'an unterminated literal'],
  ] as const)('refuses %s (%s)', (source, _why) => {
    expect(parseRefusal(source)[0]?.code).toBe('EXPR_PARSE_ERROR');
  });

  it('refuses a document string holding a lone surrogate rather than writing an unreadable escape', () => {
    // The lexer cannot read `\u{d800}` back, so emitting it would be a near miss; the walk returns
    // the refusal instead of text the parser would reject.
    expect(printRefusal(text('\ud800')).reason).toBe('self_check_failed');
    expect(printRefusal(text('ok\udfffb')).reason).toBe('self_check_failed');
  });

  it('round-trips a string built from a document, not from an author escape', () => {
    const value = `${String.fromCodePoint(0)}\u{1f}\u{7f}${String.fromCodePoint(0x1f600)}\u{2028}`;
    const node = text(value);
    expect(parseOrThrow(expectInverse(node))).toEqual(node);
  });
});

/* -------------------------------------------------------------------------------------------- */
/* Integer and decimal extremes, `[EXPR-2.1.4]` and `[EXPR-11.1.2]`.                             */
/* -------------------------------------------------------------------------------------------- */

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const MIN_SAFE = Number.MIN_SAFE_INTEGER;

describe('numeric extremes', () => {
  it.each([
    ['zero', '0', 0],
    ['one', '1', 1],
    ['minus one', '-1', -1],
    ['max safe integer', '9007199254740991', MAX_SAFE],
    ['max safe integer less one', '9007199254740990', MAX_SAFE - 1],
    ['min safe integer', '-9007199254740991', MIN_SAFE],
    ['min safe integer plus one', '-9007199254740990', MIN_SAFE + 1],
  ] as const)('prints the %s as itself', (_label, source, value) => {
    const node = parseOrThrow(source);
    expect(node).toMatchObject({ kind: 'literal', domain: 'integer', value });
    expect(printOrThrow(node)).toBe(source);
    expect(parseOrThrow(source)).toEqual(node);
  });

  it.each([
    ['9007199254740992', 'above the safe range'],
    ['-9007199254740992', 'below the safe range'],
    ['900719925474099100', 'far above the safe range'],
  ] as const)('refuses %s (%s)', (source, _why) => {
    expect(parseRefusal(source)[0]?.code).toBe('EXPR_PARSE_ERROR');
  });

  it.each([
    ['-0', 'the signed zero'],
    ['01', 'a leading zero'],
    ['00', 'two leading zeros'],
    ['1e3', 'an exponent'],
    ['1E3', 'an upper-case exponent'],
    ['1.', 'a decimal point with no fraction'],
    ['1..2', 'two decimal points'],
  ] as const)('refuses %s (%s)', (source, _why) => {
    expect(parseRefusal(source)[0]?.code).toBe('EXPR_PARSE_ERROR');
  });

  it('refuses an integer literal a document can carry but the grammar cannot spell', () => {
    expect(printRefusal(integer(MAX_SAFE + 1)).reason).toBe('self_check_failed');
    expect(printRefusal(integer(1.5)).reason).toBe('self_check_failed');
    expect(printRefusal(integer(Number.NaN)).reason).toBe('self_check_failed');
  });

  it.each([
    ['0.5', 'a half'],
    ['-0.5', 'a negative half'],
    ['123456789.0123', 'a fractional amount'],
    ['0.000001', 'the smallest fractional step'],
    ['1234567890123456789012345678901.2', 'a thirty-two-digit decimal'],
  ] as const)('prints the decimal %s (%s) as its canonical text', (source, _why) => {
    const node = parseOrThrow(source);
    expect(node).toMatchObject({ kind: 'literal', domain: 'decimal' });
    expect(expectInverse(node)).toBe(`decimal ${JSON.stringify(source)}`);
  });

  it.each([
    ['decimal "01.5"', 'a leading zero in a typed decimal'],
    ['decimal "1.50"', 'a trailing fractional zero'],
    ['decimal "-0"', 'the signed zero'],
    ['decimal "1e3"', 'an exponent'],
    ['decimal ""', 'no digits'],
  ] as const)('refuses %s (%s)', (source, _why) => {
    expect(parseRefusal(source)[0]?.code).toBe('EXPR_PARSE_ERROR');
  });
});

/* -------------------------------------------------------------------------------------------- */
/* Money, date and instant literals: the typed domains of `[EXPR-2.1.4]`.                        */
/* -------------------------------------------------------------------------------------------- */

describe('money, date and instant literals', () => {
  it.each([
    ['money { "minor": "0", "currency": "AUD", "scale": 0 }', 'zero at scale zero'],
    ['money { "minor": "-1050", "currency": "USD", "scale": 2 }', 'a negative minor'],
    ['money { "minor": "1", "currency": "EUR", "scale": 6 }', 'scale six'],
    ['money { "minor": "9007199254740991", "currency": "GBP", "scale": 3 }', 'a wide minor'],
  ] as const)('prints %s (%s) as itself', (source, _why) => {
    const node = parseOrThrow(source);
    expect(node).toMatchObject({ kind: 'literal', domain: 'money' });
    expect(printOrThrow(node)).toBe(source);
    expect(parseOrThrow(source)).toEqual(node);
  });

  it.each([
    ['money { "minor": "0", "currency": "AUD", "scale": 7 }', 'a scale above six'],
    ['money { "minor": "0", "currency": "aud", "scale": 2 }', 'a lower-case currency'],
    ['money { "minor": "0", "currency": "AU", "scale": 2 }', 'a two-letter currency'],
    ['money { "minor": "10.50", "currency": "AUD", "scale": 2 }', 'a fractional minor'],
    ['money { "minor": 1050, "currency": "AUD", "scale": 2 }', 'a numeric minor'],
    ['money { "minor": "1050", "currency": "AUD", "scale": "2" }', 'a string scale'],
    ['money { "minor": "1050", "currency": "AUD", "scale": -1 }', 'a negative scale'],
    ['money { "minor": "1050", "currency": "AUD" }', 'a missing scale'],
    ['money { "minor": "1050", "currency": "AUD", "scale": 2, "extra": 1 }', 'an extra member'],
    ['money { "currency": "AUD", "minor": "1050", "scale": 2 }', 'the members out of order'],
  ] as const)('refuses %s (%s)', (source, _why) => {
    expect(parseRefusal(source)[0]?.code).toBe('EXPR_PARSE_ERROR');
  });

  it('refuses a money literal whose value is not a money record', () => {
    expect(printRefusal({ kind: 'literal', domain: 'money', value: { minor: 'x' } }).reason).toBe(
      'self_check_failed',
    );
    expect(printRefusal(money('0', 'AUD', 7)).reason).toBe('self_check_failed');
  });

  it.each([
    ['date "2026-11-21"', 'an ordinary day'],
    ['date "2024-02-29"', 'a leap day'],
    ['date "1970-01-01"', 'the epoch'],
    ['date "9999-12-31"', 'the last four-digit day'],
  ] as const)('prints %s (%s) as itself', (source, _why) => {
    expect(printOrThrow(parseOrThrow(source))).toBe(source);
    expect(parseOrThrow(source)).toEqual(parseOrThrow(printOrThrow(parseOrThrow(source))));
  });

  it.each([
    ['date "2026-02-30"', 'an impossible day'],
    ['date "2025-02-29"', 'a leap day in a common year'],
    ['date "2026-13-01"', 'a thirteenth month'],
    ['date "2026-1-01"', 'a one-digit month'],
    ['date "2026-11-21T00:00:00Z"', 'a time on a plain date'],
    ['decode "2026-11-21"', 'an unknown typed keyword'],
    ['decimal 1.5', 'an unquoted typed literal'],
  ] as const)('refuses %s (%s)', (source, _why) => {
    expect(parseRefusal(source)[0]?.code).toBe('EXPR_PARSE_ERROR');
  });

  it.each([
    ['instant "2026-11-21T00:00:00.000Z"', 'midnight'],
    ['instant "2026-11-21T23:59:59.999Z"', 'the last millisecond'],
    ['instant "2024-02-29T12:30:45.001Z"', 'a leap day at noon'],
  ] as const)('prints %s (%s) as itself', (source, _why) => {
    expect(printOrThrow(parseOrThrow(source))).toBe(source);
  });

  it.each([
    ['instant "2026-11-21T00:00:00Z"', 'no fractional digits'],
    ['instant "2026-11-21T00:00:00.1Z"', 'one fractional digit'],
    ['instant "2026-11-21"', 'no time at all'],
    ['instant "2026-11-21T00:00:00.000+01:00"', 'an offset instead of Z'],
    ['instant "2026-02-30T00:00:00.000Z"', 'an impossible day'],
  ] as const)('refuses %s (%s)', (source, _why) => {
    expect(parseRefusal(source)[0]?.code).toBe('EXPR_PARSE_ERROR');
  });
});

/* -------------------------------------------------------------------------------------------- */
/* `$it` paths, `[EXPR-3.1.5]`: the sigil is compiled, so it must survive both directions.        */
/* -------------------------------------------------------------------------------------------- */

describe('implicit-binder paths', () => {
  it.each([
    ['$it', '$it'],
    ['$i', '$i'],
    ['$prev', '$prev'],
    ['$next', '$next'],
    ['$it.amount', '$it.amount'],
    ['$it.a.b.c', '$it.a.b.c'],
    ['$prev.f_total', '$prev.f_total'],
  ] as const)('prints %s as itself', (source, _why) => {
    const node = parseOrThrow(source);
    expect(node).toMatchObject({ kind: 'path', path: source });
    expect(printOrThrow(node)).toBe(source);
  });

  it('keeps `$it` and a root named `it` two different paths', () => {
    expect(parseOrThrow('$it.amount')).not.toEqual(parseOrThrow('it.amount'));
    expect(expectInverse(path('$it.amount'))).toBe('$it.amount');
    expect(expectInverse(path('it.amount'))).toBe('it.amount');
  });

  it('spells an implicit binder inside a comprehension body', () => {
    expect(
      expectInverse(
        call('sum', [comprehension('m', path('f_items'), { valueExpr: path('$it.f_total') })]),
      ),
    ).toBe('sum(m in f_items: $it.f_total)');
  });

  it.each([
    ['f.and', 'a reserved member segment'],
    ['true.f_a', 'a reserved root'],
    ['$true', 'a reserved implicit binder'],
    ['f.not', 'a reserved word as a member'],
    ['f.in', 'the infix operator as a member'],
  ] as const)('refuses %s (%s), since the lexer reads it as a keyword', (value, _why) => {
    expect(printRefusal(path(value)).reason).toBe('reserved_path_segment');
  });

  it.each(['true', 'and', '$1', 'f.1', ''])('refuses the unspellable path %s', (value) => {
    // A path no production reads back is refused, never emitted as text that parses differently.
    const result = printRefusal(path(value));
    expect(['reserved_path_segment', 'self_check_failed']).toContain(result.reason);
  });
});

/* -------------------------------------------------------------------------------------------- */
/* The three budgets of `[EXPR-3.1.4]`/`[EXPR-17.1.1]`.                                          */
/* -------------------------------------------------------------------------------------------- */

/** `not` over `depth` nested `not`s: the tree depth is `depth + 1`. */
function negationChain(depth: number): ExprNode {
  let node: ExprNode = path('f_a');
  for (let level = 0; level < depth; level += 1) node = not(node);
  return node;
}

function sources(count: number): string[] {
  return Array.from({ length: count }, (_unused, index) => `f_${String(index)}`);
}

describe('budgets', () => {
  it('parses a source at exactly the 4000-token budget and prints it inside it', () => {
    // `not` plus a list of 1999 items: 1 + 1 + 1999 + 1998 + 1 = 4000 tokens.
    const source = `not [${sources(1999).join(', ')}]`;
    const node = parseOrThrow(source);
    expect(nodeCount(node)).toBe(2001);
    const printed = printOrThrow(node);
    expect(printed).toBe(source);
    expect(parseOrThrow(printed)).toEqual(node);
  });

  it('refuses a source one token past the budget', () => {
    // A list of 2000 items is 2 + 2000 + 1999 = 4001 tokens.
    const refusal = parseRefusal(`[${sources(2000).join(', ')}]`);
    expect(refusal[0]?.code).toBe('COST_BUDGET_EXCEEDED');
  });

  it('parses the deepest tree the grammar admits and prints it back', () => {
    // `[EXPR-3.1.4]`: 32 levels, so 31 `not`s over a leaf.
    const source = `${'not '.repeat(31)}f_a`;
    const node = parseOrThrow(source);
    expect(nodeCount(node)).toBe(32);
    expect(printOrThrow(node)).toBe(source);
    expect(parseOrThrow(source)).toEqual(node);
  });

  it('refuses a source one level past the depth budget', () => {
    expect(parseRefusal(`${'not '.repeat(32)}f_a`)[0]?.code).toBe('COST_BUDGET_EXCEEDED');
  });

  it('refuses to print a tree past the depth budget instead of overflowing the stack', () => {
    expect(printRefusal(negationChain(32)).reason).toBe('self_check_failed');
    expect(printRefusal(negationChain(39)).reason).toBe('self_check_failed');
    expect(printRefusal(negationChain(3900)).reason).toBe('self_check_failed');
  });

  it('refuses to print a tree past the node budget', () => {
    // 4000 operands plus the connective is 4001 nodes, at depth 2.
    const node = connect(
      'and',
      sources(4000).map((name) => path(name)),
    );
    expect(nodeCount(node)).toBe(MAX_AST_NODES + 1);
    expect(printRefusal(node)).toMatchObject({ reason: 'self_check_failed' });
  });

  it('keeps the budgets off-by-one-correct on the node count itself', () => {
    // The parser's token budget is never looser than its node budget for a parsed tree, so the
    // node bound is the one a hand-built tree can exceed; `[EXPR-3.1.4]` states both as 4000.
    expect(nodeCount(parseOrThrow(`[${sources(1999).join(', ')}]`))).toBe(2000);
    expect(
      nodeCount(
        connect(
          'and',
          sources(3999).map((name) => path(name)),
        ),
      ),
    ).toBe(MAX_AST_NODES);
    expect(MAX_AST_DEPTH).toBe(32);
  });
});

/* -------------------------------------------------------------------------------------------- */
/* Canonical budget boundary.                                                                    */
/* -------------------------------------------------------------------------------------------- */

describe('canonical budget boundary: a source the parser accepts whose canonical spelling is over budget', () => {
  /**
   * A list of `items` decimals written in the one-token untyped form `1.5`.
   *
   * `[EXPR-2.1.4]` accepts it and `[EXPR-17.1.1]` admits it: 2669 source tokens and 1335 nodes are
   * both inside the budget. The canonical spelling of a decimal literal is the *typed* form
   * `decimal "1.5"`, two tokens each, so the printer's first draft for this tree is 4003 tokens —
   * past the same `[EXPR-17.1.1]` limit. The printer therefore retries with the untyped spelling
   * the lexer reads back as the same decimal, and the tree stays printable inside the budget it
   * came from.
   */
  function decimalList(items: number): string {
    return `[${Array.from({ length: items }, () => '1.5').join(', ')}]`;
  }

  it('prints 1333 of them, so the asymmetry is the token count and not the tree', () => {
    // Control: one item fewer is 3 * 1333 + 1 = 4000 printed tokens — exactly the budget.
    const items = 1333;
    const source = decimalList(items);
    expect(2 * items + 1).toBeLessThanOrEqual(MAX_SOURCE_TOKENS);
    expect(3 * items + 1).toBe(MAX_SOURCE_TOKENS);
    const node = parseOrThrow(source);
    expect(nodeCount(node)).toBe(items + 1);
    expect(printOrThrow(node)).toBe(
      `[${Array.from({ length: items }, () => 'decimal "1.5"').join(', ')}]`,
    );
    expectFixpoint(source);
  });

  it('prints 1334 of them although the typed spelling alone would be over budget', () => {
    const items = 1334;
    const source = decimalList(items);
    const sourceTokens = 2 * items + 1;
    const typedTokens = 3 * items + 1;
    expect(sourceTokens).toBeLessThanOrEqual(MAX_SOURCE_TOKENS);
    expect(typedTokens).toBeGreaterThan(MAX_SOURCE_TOKENS);

    const node = parseOrThrow(source);
    expect(nodeCount(node)).toBeLessThanOrEqual(MAX_AST_NODES);

    const printed = printExpr(node);
    expect(
      printed.ok ? 'ok' : `${printed.reason}: ${printed.detail}`,
      'printExpr must print a tree the parser produced inside every budget',
    ).toBe('ok');
    if (!printed.ok) return;
    // The fallback is the one-token spelling, so the printed text is the source the author wrote.
    expect(printed.source).toBe(source);
    expect(parseOrThrow(printed.source)).toEqual(node);
  });

  it('prints 1335 of them with the same one-token fallback', () => {
    const items = 1335;
    const source = decimalList(items);
    expect(2 * items + 1).toBeLessThanOrEqual(MAX_SOURCE_TOKENS);
    const node = parseOrThrow(source);
    expect(nodeCount(node)).toBe(items + 1);

    const printed = printOrThrow(node);
    expect(printed).toBe(source);
    expect(parseOrThrow(printed)).toEqual(node);
    expectFixpoint(source);
  });

  it('is byte-stable for the same over-budget AST, however the tree was built', () => {
    const items = 1334;
    const parsed = parseOrThrow(decimalList(items));
    const handBuilt = list(Array.from({ length: items }, () => decimal('1.5')));
    expect(handBuilt).toEqual(parsed);

    const source = printOrThrow(parsed);
    expect(source).toBe(decimalList(items));
    expect(printOrThrow(parsed)).toBe(source);
    expect(printOrThrow(handBuilt)).toBe(source);
    expect(printOrThrow(parseOrThrow(source))).toBe(source);
  });

  it('keeps a 34-significant-digit decimal inside the shorter spelling', () => {
    // The untyped literal is held to the same 34-significant-digit bound as the typed one, so the
    // fallback cannot smuggle a value the lexer would refuse back in on the second pass.
    const wide = '1.234567890123456789012345678901234';
    expect(wide.replace('.', '')).toHaveLength(34);
    const source = `[${Array.from({ length: 1334 }, () => wide).join(', ')}]`;
    const node = parseOrThrow(source);
    const printed = printOrThrow(node);
    expect(printed).toBe(source);
    expect(parseOrThrow(printed)).toEqual(node);
  });

  it('keeps exactly 4000 canonical tokens inside the budget', () => {
    // 1333 typed zero decimals: `[` + 1333 * (`decimal`, `"0"`, `,`) + `]` is exactly 4000 tokens.
    // A zero has no one-token spelling (the token `0` is an integer), so the typed form is forced
    // and sits on the boundary rather than past it.
    const items = 1333;
    expect(3 * items + 1).toBe(MAX_SOURCE_TOKENS);
    const node = list(Array.from({ length: items }, () => decimal('0')));
    const printed = printOrThrow(node);
    expect(printed).toBe(`[${Array.from({ length: items }, () => 'decimal "0"').join(', ')}]`);
    expect(parseOrThrow(printed)).toEqual(node);
  });

  it('refuses a tree whose shortest faithful spelling is over budget, with the budget reason', () => {
    // The same accepted source shape as above, but `0.0` compiles to the decimal zero, whose only
    // token is the typed `decimal "0"`: 1334 * 3 + 1 = 4003 printed tokens. The printer must not
    // re-spell `0` as the integer token `0`, and must name the printed budget rather than report
    // the parser's token refusal as a failed self-check.
    const items = 1334;
    const source = `[${Array.from({ length: items }, () => '0.0').join(', ')}]`;
    const node = parseOrThrow(source);
    expect(nodeCount(node)).toBe(items + 1);

    const printed = printExpr(node);
    expect(printed.ok, 'a tree with no in-budget faithful spelling must be refused').toBe(false);
    if (printed.ok) return;
    expect(printed.reason).toBe('printed_budget_exceeded');
    expect(printed.detail).toContain('4000-token');
  });

  it.each([
    ['an `if` with one operand', { kind: 'if', args: [path('f_a')] }],
    ['a comparison with one operand', { kind: 'compare', op: '==', args: [path('f_a')] }],
    ['a `not` with no operand', { kind: 'not', args: [] }],
  ] as const)('refuses %s instead of raising', (_label, tree) => {
    // A malformed-arity node reaches the printer through the document boundary, where the tuple
    // arity is no longer a compile-time guarantee. It must be a tagged refusal, never a TypeError.
    const node = tree as unknown as ExprNode;
    expect(() => printExpr(node)).not.toThrow();
    const result = printExpr(node);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('self_check_failed');
    expect(result.detail.length).toBeGreaterThan(0);
  });
});
