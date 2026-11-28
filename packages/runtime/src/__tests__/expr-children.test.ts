import { describe, expect, it } from 'vitest';
import { childNodes } from '../model/expr-children.js';
import type { ExprNode } from '../model/types.js';

/**
 * The one child list every walk reads.
 *
 * The compile-time half of this contract is the exhaustive switch in `childNodes`: a new node kind
 * fails there. This file proves the *content* — that each kind reports the children it evaluates,
 * in the order it evaluates them — so a walk cannot be silently ordered differently from the
 * evaluator.
 */

const path = (name: string): ExprNode => ({ kind: 'path', path: name });
const literal = (value: string): ExprNode => ({ kind: 'literal', domain: 'decimal', value });

/**
 * One sample per kind, typed so a kind added to the union fails this file's compilation.
 *
 * The `Record<ExprNode['kind'], …>` is the point: exhaustiveness here is a type error, not a
 * convention someone remembers.
 */
const SAMPLES: Readonly<Record<ExprNode['kind'], ExprNode>> = {
  literal: literal('1'),
  path: path('f_a'),
  list: { kind: 'list', items: [literal('1')] },
  and: { kind: 'and', args: [path('f_a'), path('f_b')] },
  or: { kind: 'or', args: [path('f_a'), path('f_b')] },
  not: { kind: 'not', args: [path('f_a')] },
  compare: { kind: 'compare', op: '==', args: [path('f_a'), path('f_b')] },
  if: { kind: 'if', args: [path('f_a'), literal('1'), literal('2')] },
  coalesce: { kind: 'coalesce', args: [path('f_a'), literal('1')] },
  call: { kind: 'call', op: 'len', args: [{ kind: 'list', items: [] }] },
  comprehension: { kind: 'comprehension', binder: { name: 'r' }, source: path('f_rows') },
};

describe('the children of one expression node', () => {
  it('states no child for a leaf', () => {
    expect(childNodes(SAMPLES.literal)).toEqual([]);
    expect(childNodes(SAMPLES.path)).toEqual([]);
  });

  it('states every operand in the order it is evaluated', () => {
    expect(childNodes(SAMPLES.list)).toEqual([literal('1')]);
    expect(childNodes(SAMPLES.and)).toEqual([path('f_a'), path('f_b')]);
    expect(childNodes(SAMPLES.or)).toEqual([path('f_a'), path('f_b')]);
    expect(childNodes(SAMPLES.not)).toEqual([path('f_a')]);
    expect(childNodes(SAMPLES.compare)).toEqual([path('f_a'), path('f_b')]);
    expect(childNodes(SAMPLES.if)).toEqual([path('f_a'), literal('1'), literal('2')]);
    expect(childNodes(SAMPLES.coalesce)).toEqual([path('f_a'), literal('1')]);
    expect(childNodes(SAMPLES.call)).toEqual([{ kind: 'list', items: [] }]);
  });

  describe('a comprehension', () => {
    it('states the source alone when it carries no element and no predicate', () => {
      expect(childNodes(SAMPLES.comprehension)).toEqual([path('f_rows')]);
    });

    it('states source, element, then predicate, which is the order they are evaluated in', () => {
      const full: ExprNode = {
        kind: 'comprehension',
        binder: { name: 'r' },
        source: path('f_rows'),
        valueExpr: path('r.f_value'),
        predicate: path('r.f_ok'),
      };
      expect(childNodes(full)).toEqual([path('f_rows'), path('r.f_value'), path('r.f_ok')]);
    });
  });

  it('covers every kind the union declares', () => {
    // The samples object is typed as a full record, so a missing kind is a compile error; this
    // assertion states the same fact at runtime so the test fails loudly if that typing is ever
    // relaxed.
    for (const [kind, node] of Object.entries(SAMPLES)) {
      expect(node.kind, kind).toBe(kind);
    }
    expect(Object.keys(SAMPLES)).toHaveLength(11);
  });

  it('reaches every node of a nested tree exactly once', () => {
    const tree: ExprNode = {
      kind: 'if',
      args: [
        {
          kind: 'compare',
          op: '==',
          args: [
            path('f_a'),
            {
              kind: 'call',
              op: 'len',
              args: [{ kind: 'list', items: [literal('1'), literal('2')] }],
            },
          ],
        },
        path('f_b'),
        path('f_c'),
      ],
    };

    const seen: string[] = [];
    const visit = (node: ExprNode): void => {
      seen.push(node.kind);
      for (const child of childNodes(node)) visit(child);
    };
    visit(tree);

    expect(seen).toEqual([
      'if',
      'compare',
      'path',
      'call',
      'list',
      'literal',
      'literal',
      'path',
      'path',
    ]);
  });
});
