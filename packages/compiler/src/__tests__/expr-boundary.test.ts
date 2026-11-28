import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { CompileResult } from '@azx-pbc/axiom-compiler';
import { exprNodeOf, MalformedCompiledNode } from '../expr/boundary.js';

/**
 * The boundary between a document's compiled-form expression and the `ExprNode` union.
 *
 * The closed metaschema states the members an `exprNode` may carry, but its definitions are
 * shared across variants, so a tree can name one variant's `kind` beside another variant's
 * members and still validate. The compiler narrows the tree per variant before any check
 * reads it, so a valid node is compiled unchanged and a node outside the union is a
 * diagnostic rather than an exception.
 */

/** A minimal compiled-form document whose one rule carries `expr`. */
function documentOf(expr: unknown): Record<string, unknown> {
  return {
    schemaId: 'expr_boundary',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
      { fieldId: 'f_code', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_key' },
        fields: [
          { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_row_points', primitive: 'integer', control: 'integer' },
        ],
      },
    ],
    messages: { 'validate.boundary': { en: 'The record does not pass.' } },
    rules: [
      {
        ruleId: 'r_boundary',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.boundary',
        expr,
      },
    ],
  };
}

function compileExpr(expr: unknown): CompileResult {
  return compile(JSON.stringify(documentOf(expr)));
}

const path = (name: string): Record<string, unknown> => ({ kind: 'path', path: name });
const literal = (domain: string, value: unknown): Record<string, unknown> => ({
  kind: 'literal',
  domain,
  value,
});

describe('a compiled-form expression node', () => {
  it('compiles a list literal and binds it where a list is an operand', () => {
    // `list` is the one variant whose elements are called `items`; reading the shared `args`
    // member would refuse every list a document states.
    const result = compileExpr({
      kind: 'compare',
      op: 'in',
      args: [
        path('f_amount'),
        { kind: 'list', items: [literal('decimal', '1'), literal('decimal', '2')] },
      ],
    });
    expect(result.ok).toBe(true);
  });

  it('compiles a nested list inside a comprehension body', () => {
    const result = compileExpr({
      kind: 'call',
      op: 'all',
      args: [
        {
          kind: 'comprehension',
          binder: { name: 'row' },
          source: path('f_rows'),
          predicate: {
            kind: 'compare',
            op: 'in',
            args: [path('$it.f_row_points'), { kind: 'list', items: [literal('integer', 1)] }],
          },
        },
      ],
    });
    expect(result.ok).toBe(true);
  });

  it('reads a nested node into a fresh tree of its own', () => {
    // The parse rebuilds every node rather than passing the document's objects through, so a
    // compiled artifact cannot alias the document a caller still holds.
    const source: Record<string, unknown> = {
      kind: 'compare',
      op: '>',
      args: [path('f_amount'), literal('decimal', '0')],
    };
    const node = exprNodeOf(source, '$.rules[0].expr');
    expect(node).not.toBe(source);
    expect(node).toEqual(source);
    if (node.kind !== 'compare') throw new Error('the parsed node is not a comparison');
    const sourceArgs = source['args'];
    if (!Array.isArray(sourceArgs)) throw new Error('the fixture has no argument list');
    expect(node.args[0]).not.toBe(sourceArgs[0]);
  });
});

describe('the structural parse behind a document-supplied node', () => {
  // The closed metaschema refuses most malformed trees before the parse runs; these cases pin
  // the parse itself, which is the second statement of the same contract. A document the
  // metaschema admits and this refuses reaches the author as a diagnostic, not a stack trace.
  function refusal(value: unknown): string {
    try {
      exprNodeOf(value, '$.rules[0].expr');
    } catch (error) {
      if (!(error instanceof MalformedCompiledNode)) throw error;
      return error.message;
    }
    throw new Error('the node parsed when it should have been refused');
  }

  it('reads `items` on a list node, not the shared `args` member', () => {
    expect(refusal({ kind: 'list', args: [literal('decimal', '1')] })).toContain(
      '`list` declares no `args`',
    );
    expect(refusal({ kind: 'list' })).toContain('`items` is not a list');
    expect(exprNodeOf({ kind: 'list', items: [] }, '$.x')).toEqual({ kind: 'list', items: [] });
  });

  it('refuses a comprehension with no body', () => {
    expect(
      refusal({ kind: 'comprehension', binder: { name: 'row' }, source: path('f_rows') }),
    ).toContain('carries no body');
  });

  it('refuses an operator with the wrong arity', () => {
    expect(refusal({ kind: 'not', args: [path('f_code'), path('f_code')] })).toContain(
      'wants 1 operand',
    );
    expect(refusal({ kind: 'and', args: [path('f_code')] })).toContain('wants at least 2');
  });

  it('refuses a call whose width its operator signature does not admit', () => {
    // The metaschema states one `call` shape for every operator, so nothing before this walk
    // knows that `len` takes one operand. Without the shared arity table a two-operand `len`
    // reaches the evaluator, which only fails closed because its own dispatcher re-checks.
    expect(refusal({ kind: 'call', op: 'len', args: [] })).toContain('takes 1 argument, found 0');
    expect(
      refusal({
        kind: 'call',
        op: 'len',
        args: [literal('string', 'abc'), literal('string', 'z')],
      }),
    ).toContain('takes 1 argument, found 2');
    expect(
      refusal({
        kind: 'call',
        op: 'round',
        args: [literal('decimal', '1'), literal('integer', 2), literal('string', 'half_up')],
      }),
    ).toContain('takes 2 arguments, found 3');
    // An arithmetic call is n-ary by construction and has no fixed width to exceed.
    expect(exprNodeOf({ kind: 'call', op: '+', args: [path('f_amount')] }, '$.x')).toEqual({
      kind: 'call',
      op: '+',
      args: [path('f_amount')],
    });
  });

  it('refuses a node kind the union does not name, and a member its variant does not declare', () => {
    expect(refusal({ kind: 'pattern', pattern: '*' })).toContain('is not an expression node kind');
    expect(refusal({ kind: 'path', path: 'f_code', args: [] })).toContain(
      '`path` declares no `args`',
    );
  });
});
