import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileExpr, parseExpr, printExpr } from '@azx-pbc/axiom-compiler';
import { evaluateExpr } from '@azx-pbc/axiom-runtime';
import type { ExprNode, ExpressionDeclarations } from '@azx-pbc/axiom-runtime';

/**
 * Regression suite for the `compiler-expr-grammar` contract:
 * published grammar derivations, numeric-literal member diagnostics,
 * ternary conditionals inside aggregate arguments, duplicate-free aggregate
 * refusal text, and unambiguous `.length` vs record member handling.
 */

const repoRoot = path.resolve(import.meta.dirname, '../../../../');
const GRAMMAR = readFileSync(path.join(repoRoot, 'spec/grammar/expr-v1.ebnf'), 'utf8');

function rhsOf(name: string): string {
  const match = new RegExp(`^${name}\\s*=\\s*(.*)$`, 'm').exec(GRAMMAR);
  if (match?.[1] === undefined) throw new Error(`the grammar states no \`${name}\` production`);
  return match[1];
}

function nodeOf(source: string): ExprNode {
  const parsed = parseExpr(source);
  if (!parsed.ok) throw new Error(`\`${source}\` was refused: ${parsed.diagnostics[0]?.detail}`);
  return parsed.node;
}

describe('the published grammar derives what the parser accepts', () => {
  it('reaches `methodProperty` from `primary`, so `x.length` has a derivation', () => {
    expect(rhsOf('primary')).toContain('methodProperty');
  });

  it('admits a method call as a method-call receiver, so a chain has a derivation', () => {
    expect(rhsOf('methodCall')).toContain('methodCall');
    expect(nodeOf('f_s.trim().toUpperCase()')).toMatchObject({ kind: 'call', op: 'upper' });
  });

  it.each(['===', '!==', 'None', 'nil'])(
    'states the published spelling %s, which the lexer accepts and the compiler compiles',
    (terminal) => {
      expect(GRAMMAR).toContain(terminal);
    },
  );

  it.each(['1.length', '1.5.length', '-1.length', '1.trim()'])(
    'refuses numeric member read %s without a misleading malformed-number message',
    (source) => {
      const parsed = parseExpr(source);
      expect(parsed.ok).toBe(false);
      if (parsed.ok) return;
      const detail = parsed.diagnostics[0]?.detail ?? '';
      expect(parsed.diagnostics[0]?.code).toBe('EXPR_PARSE_ERROR');
      expect(detail).not.toContain('decimal literal needs');
      expect(detail).not.toContain('one decimal point at most');
      expect(detail).toContain('numeric literal has no member or method');
    },
  );

  it('keeps the decimal-literal refusals for genuine malformed numbers', () => {
    const trailingDot = parseExpr('1.');
    expect(trailingDot.ok).toBe(false);
    if (!trailingDot.ok) {
      expect(trailingDot.diagnostics[0]?.detail).toContain('decimal literal needs');
    }

    const secondDot = parseExpr('1.2.5');
    expect(secondDot.ok).toBe(false);
    if (!secondDot.ok) {
      expect(secondDot.diagnostics[0]?.detail).toContain('one decimal point at most');
    }
  });
});

describe('an aggregate argument that is a ternary is not a comprehension', () => {
  it('parses `x in xs ? a : b` as the conditional the grammar derives', () => {
    const parsed = parseExpr('all(x in f_items ? true : false)');
    expect(parsed.ok, parsed.ok ? '' : parsed.diagnostics[0]?.detail).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.node).toMatchObject({
      kind: 'call',
      op: 'all',
      args: [{ kind: 'if' }],
    });
  });

  it('still parses a comprehension whose source expression is a ternary', () => {
    const parsed = parseExpr('sum(x in f_flag ? f_a : f_b : x.amount)');
    expect(parsed.ok, parsed.ok ? '' : parsed.diagnostics[0]?.detail).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.node).toMatchObject({
      kind: 'call',
      op: 'sum',
      args: [
        {
          kind: 'comprehension',
          binder: { name: 'x' },
          source: { kind: 'if' },
          valueExpr: { kind: 'path', path: 'x.amount' },
        },
      ],
    });
  });

  it('parses nested ternaries in aggregate arguments as conditionals', () => {
    const parsed = parseExpr('any(x in f_items ? f_a ? true : false : false)');
    expect(parsed.ok, parsed.ok ? '' : parsed.diagnostics[0]?.detail).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.node).toMatchObject({
      kind: 'call',
      op: 'any',
      args: [{ kind: 'if' }],
    });
  });
});

describe('the comprehension repair names each aggregate once', () => {
  it('lists the aggregates without repeating a name', () => {
    const parsed = parseExpr('len(x in f_items: x)');
    if (parsed.ok) throw new Error('the comprehension was accepted');
    const detail = parsed.diagnostics[0]?.detail ?? '';
    expect(detail).not.toContain('`sum`, `sum`');
    const listed = [...detail.matchAll(/`([a-z_]+)`/g)]
      .map((match) => match[1])
      .filter((name): name is string => name !== undefined && name !== 'len');
    expect(new Set(listed).size).toBe(listed.length);
    expect(listed).toEqual([
      'sum',
      'count_distinct',
      'min',
      'max',
      'is_unique',
      'avg',
      'median',
      'first',
      'last',
      'mode',
      'map',
      'filter',
      'all',
      'any',
      'count_where',
    ]);
  });
});

describe('the `member` deprecation replacement keeps the node', () => {
  it('states a postfix read that means the same node for every member name', () => {
    // A call receiver's postfix member read (`lookup(t, [k]).col`) lowers to the same
    // `member(call, "col")` AST node for every member name, including `length`.
    const call = nodeOf('member(lookup(t_dims, [f_k]), "length")');
    const postfix = nodeOf('lookup(t_dims, [f_k]).length');
    expect(postfix).toEqual(call);
    // A path receiver's member path (`f_t.length`) stays a path node, matching `f_t.col`.
    expect(nodeOf('f_t.length')).toEqual({ kind: 'path', path: 'f_t.length' });
  });

  it('round-trips `member(call, "length")` and path `.length` through `printExpr`', () => {
    const trimMember = printExpr(nodeOf('member(trim(f_s), "length")'));
    expect(trimMember).toEqual({ ok: true, source: 'trim(f_s).length' });
    const lookupMember = printExpr(nodeOf('member(lookup(t_dims, [f_k]), "length")'));
    expect(lookupMember).toEqual({ ok: true, source: 'lookup(t_dims, [f_k]).length' });
    const recordPath = printExpr(nodeOf('f_t.length'));
    expect(recordPath).toEqual({ ok: true, source: 'f_t.length' });
  });

  it('resolves `.length` on records and lookup outputs as a member and on strings/lists as `len`', () => {
    const declarations: ExpressionDeclarations = {
      fields: [
        { fieldId: 'f_k', primitive: 'string', control: 'text' },
        { fieldId: 'f_s', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_items',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'integer' },
        },
        {
          fieldId: 'f_box',
          primitive: 'record',
          fields: [{ fieldId: 'length', primitive: 'integer', control: 'integer' }],
        },
      ],
      datasets: [
        {
          tableId: 't_dims',
          kind: 'lookup',
          binding: 'behavior',
          columns: [
            { columnId: 'code', primitive: 'string', role: 'key' },
            { columnId: 'length', primitive: 'string', role: 'output' },
          ],
        },
      ],
    };

    const lookupLength = compileExpr('lookup(t_dims, [f_k]).length', declarations);
    expect(lookupLength.ok, lookupLength.ok ? '' : lookupLength.diagnostics[0]?.detail).toBe(true);
    if (lookupLength.ok) {
      expect(lookupLength.expression.expr).toMatchObject({ kind: 'call', op: 'member' });
    }

    const recordLength = compileExpr('f_box.length', declarations);
    expect(recordLength.ok, recordLength.ok ? '' : recordLength.diagnostics[0]?.detail).toBe(true);
    if (recordLength.ok) {
      expect(recordLength.expression.expr).toEqual({ kind: 'path', path: 'f_box.length' });
      expect(evaluateExpr(recordLength.expression, { values: { f_box: { length: 42 } } })).toEqual({
        kind: 'value',
        value: 42,
        diagnostics: [],
      });
    }

    for (const [source, expectedOp] of [
      ['f_s.length', 'len'],
      ['f_items.length', 'len'],
      ['f_s.trim().length', 'len'],
      ['[1, 2].length', 'len'],
    ] as const) {
      const compiled = compileExpr(source, declarations);
      expect(compiled.ok, compiled.ok ? '' : compiled.diagnostics[0]?.detail).toBe(true);
      if (compiled.ok) {
        expect(compiled.expression.expr).toMatchObject({ kind: 'call', op: expectedOp });
      }
    }

    // Explicit `member(trim(f_s), "length")` is a record read on a string, so it is refused
    // rather than silently rewritten to `len`.
    const explicitMemberOnString = compileExpr('member(trim(f_s), "length")', declarations);
    expect(explicitMemberOnString.ok).toBe(false);
    if (!explicitMemberOnString.ok) {
      expect(explicitMemberOnString.diagnostics[0]?.code).toBe('TYPE_MISMATCH');
      expect(explicitMemberOnString.diagnostics[0]?.detail).toContain('requires a record');
    }

    // `present` and `digest` require field paths: a record member `f_box.length` stays a path,
    // while `f_s.length` lowers to `len(f_s)` and is refused as a non-path operand.
    expect(compileExpr('present(f_box.length)', declarations).ok).toBe(true);
    const presentStringLength = compileExpr('present(f_s.length)', declarations);
    expect(presentStringLength.ok).toBe(false);
    if (!presentStringLength.ok) {
      expect(presentStringLength.diagnostics[0]?.code).toBe('TYPE_MISMATCH');
    }

    const digestStringLength = compileExpr('digest([f_s.length], 1)', declarations);
    expect(digestStringLength.ok).toBe(false);
    if (!digestStringLength.ok) {
      expect(digestStringLength.diagnostics[0]?.code).toBe('TYPE_MISMATCH');
    }

    // Trailing segments after `.length` on a string or list are refused cleanly as member reads
    // on an integer.
    const trailingAfterLength = compileExpr('f_s.length.foo', declarations);
    expect(trailingAfterLength.ok).toBe(false);
    if (!trailingAfterLength.ok) {
      expect(trailingAfterLength.diagnostics[0]?.code).toBe('TYPE_MISMATCH');
      expect(trailingAfterLength.diagnostics[0]?.detail).toContain('an integer has no member');
    }

    // Context roots and comprehension binders lower `.length` on strings/lists too.
    const withContextAndRows: ExpressionDeclarations = {
      fields: [
        {
          fieldId: 'f_words',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          items: { primitive: 'string' },
        },
        {
          fieldId: 'f_boxes',
          primitive: 'array',
          rowKey: { mode: 'assigned' },
          fields: [{ fieldId: 'length', primitive: 'integer', control: 'integer' }],
        },
      ],
      context: {
        roots: [
          { path: 'context.note', primitive: 'string' },
          { path: 'context.tags', primitive: 'array', items: { primitive: 'string' } },
        ],
      },
    };
    const ctxString = compileExpr('context.note.length', withContextAndRows);
    expect(ctxString.ok, ctxString.ok ? '' : ctxString.diagnostics[0]?.detail).toBe(true);
    if (ctxString.ok) expect(ctxString.expression.expr).toMatchObject({ kind: 'call', op: 'len' });

    const ctxArray = compileExpr('context.tags.length', withContextAndRows);
    expect(ctxArray.ok, ctxArray.ok ? '' : ctxArray.diagnostics[0]?.detail).toBe(true);
    if (ctxArray.ok) expect(ctxArray.expression.expr).toMatchObject({ kind: 'call', op: 'len' });

    const wordLen = compileExpr('sum(w in f_words: w.length)', withContextAndRows);
    expect(wordLen.ok, wordLen.ok ? '' : wordLen.diagnostics[0]?.detail).toBe(true);
    if (wordLen.ok) {
      expect(evaluateExpr(wordLen.expression, { values: { f_words: ['hi', 'there'] } })).toEqual({
        kind: 'value',
        value: '7',
        diagnostics: [],
      });
    }

    const boxLen = compileExpr('sum(b in f_boxes: b.length)', withContextAndRows);
    expect(boxLen.ok, boxLen.ok ? '' : boxLen.diagnostics[0]?.detail).toBe(true);
    if (boxLen.ok) {
      expect(
        evaluateExpr(boxLen.expression, { values: { f_boxes: [{ length: 3 }, { length: 4 }] } }),
      ).toEqual({
        kind: 'value',
        value: '7',
        diagnostics: [],
      });
    }
  });
});
