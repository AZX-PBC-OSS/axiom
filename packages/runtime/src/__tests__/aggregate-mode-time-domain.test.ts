import { describe, expect, it } from 'vitest';
import { evaluateExpr } from '../index.js';
import type { CompiledExpression, ExprNode } from '../index.js';

/**
 * `mode` over a time list is refused, and the refusal names `time`.
 *
 * `EXPR-10.2.13` states the domains `mode` accepts: integer, decimal, string, date, instant and
 * boolean. `time` is absent, exactly as the compiler's own table excludes it. The runtime's
 * ordered table must agree with both; otherwise a `list<time>` falls through to the shape
 * refusal and the author is told about "text" rather than the domain they declared.
 */

const DECLARATIONS = { fields: [] };

const time = (value: string): ExprNode => ({ kind: 'literal', domain: 'time', value });

describe('mode over a time list', () => {
  it('a time list in mode is refused or ordered as the spec states', () => {
    const compiled: CompiledExpression = {
      exprVersion: 1,
      expr: {
        kind: 'call',
        op: 'mode',
        args: [{ kind: 'list', items: [time('10:00'), time('11:00')] }],
      },
      declarations: DECLARATIONS,
    };
    const result = evaluateExpr(compiled, { values: {} });

    // The spec excludes `time`, so the answer is a refusal, and it names the domain rather than
    // a value shape ("text") the author never declared.
    expect(result.kind).toBe('failed');
    if (result.kind !== 'failed') return;
    expect(result.diagnostic.code).toBe('ENGINE_ERROR');
    expect(result.diagnostic.params?.['detail']).toContain('mode');
    expect(result.diagnostic.params?.['detail']).toContain('time');
  });
});
