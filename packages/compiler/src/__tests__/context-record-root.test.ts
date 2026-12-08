import { describe, expect, it } from 'vitest';
import { evaluate } from '@azx-pbc/axiom-runtime';
import { checkSchema, compile } from '@azx-pbc/axiom-compiler';

/**
 * A `record`-typed context root can be asked about as a whole, never read member by member.
 *
 * `CTX-1.2.1` makes a declared context root the unit a rule reads and `CTX-2.1.1` declares a
 * nested member as its own full dotted path, so `context.customer.name` names no root the
 * reader can resolve. The declaration is legal and useful — `present(context.customer)` is the
 * whole-root question — so the refusal is stated at the member read, names the record root and
 * the flattening that makes the member readable.
 */

function document(context: unknown, expr?: unknown): string {
  return JSON.stringify({
    schemaId: 's_context_record_root',
    schemaVersion: 1,
    exprVersion: 1,
    messages: { m: { en: 'ok' } },
    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
    ...(context === undefined ? {} : { context }),
    ...(expr === undefined
      ? {}
      : {
          rules: [
            {
              ruleId: 'r_present',
              kind: 'validate',
              scope: 'record',
              severity: 'block',
              evaluateOn: 'client',
              messageKey: 'm',
              expr,
            },
          ],
        }),
  });
}

const CUSTOMER = { roots: [{ path: 'customer', primitive: 'record' }] };

describe('a member read below a record context root', () => {
  it('is refused, naming the record root and the dotted root to declare', () => {
    const source = document(CUSTOMER, {
      kind: 'call',
      op: 'present',
      args: [{ kind: 'path', path: 'context.customer.name' }],
    });
    const compiled = compile(source);
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics).toEqual([
      expect.objectContaining({
        code: 'UNKNOWN_IDENTIFIER',
        path: '$.rules[0].expr',
      }),
    ]);
    const diagnostic = compiled.diagnostics[0];
    expect(diagnostic?.detail).toContain('`context.customer`');
    expect(diagnostic?.detail).toContain('`record`');
    expect(diagnostic?.detail).toContain('`context.customer.name`');
    expect(diagnostic?.detail).toContain('own root');
    expect(diagnostic?.detail).toContain('dataset table');
    expect(diagnostic?.suggestions).toEqual(['context.customer']);
    // The browser preview's verdict is the same compile.
    expect(checkSchema(source).ok).toBe(false);
  });

  it('is refused at any depth below the record root', () => {
    const compiled = compile(
      document(CUSTOMER, {
        kind: 'call',
        op: 'present',
        args: [{ kind: 'path', path: 'context.customer.contact.email' }],
      }),
    );
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics[0]?.detail).toContain('`context.customer`');
  });

  it('is refused whether the record root spells its `context.` prefix or not', () => {
    const compiled = compile(
      document(
        { roots: [{ path: 'context.customer', primitive: 'record' }] },
        { kind: 'call', op: 'present', args: [{ kind: 'path', path: 'context.customer.name' }] },
      ),
    );
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics[0]?.detail).toContain('`context.customer`');
  });

  it('bounds an over-long member path in prose without telling the author to declare a truncated path', () => {
    const longSegment = `${'a'.repeat(80)}_tail`;
    const compiled = compile(
      document(CUSTOMER, {
        kind: 'call',
        op: 'present',
        args: [{ kind: 'path', path: `context.customer.${longSegment}` }],
      }),
    );
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    const detail = compiled.diagnostics[0]?.detail ?? '';
    expect(detail).toContain(`\`context.customer.${'a'.repeat(55)}...\``);
    expect(detail).not.toContain('_tail');
    expect(detail).not.toMatch(/declare `[^`]*\.\.\.`/);
    expect(detail).toContain('declare the full dotted path as its own root');
  });
});

describe('the record context root v1 can read', () => {
  it('admits the whole-root presence question and answers it', () => {
    const source = document(CUSTOMER, {
      kind: 'call',
      op: 'present',
      args: [{ kind: 'path', path: 'context.customer' }],
    });
    const compiled = compile(source);
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const report = evaluate(
      compiled.schema,
      { values: { f_note: 'x' }, context: { customer: { name: 'Aroha' } } },
      {},
    );
    expect(report.rules[0]?.status).toBe('PASS');
  });

  it('reads a member declared as its own full dotted root', () => {
    const compiled = compile(
      document(
        {
          roots: [
            { path: 'customer', primitive: 'record' },
            { path: 'customer.name', primitive: 'string' },
          ],
        },
        { kind: 'call', op: 'present', args: [{ kind: 'path', path: 'context.customer.name' }] },
      ),
    );
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;
    const report = evaluate(
      compiled.schema,
      { values: { f_note: 'x' }, context: { customer: {}, 'customer.name': 'Aroha' } },
      {},
    );
    expect(report.rules[0]?.status).toBe('PASS');
  });

  it('admits an array root with an item declaration', () => {
    const compiled = compile(
      document({ roots: [{ path: 'tags', primitive: 'array', items: { primitive: 'string' } }] }),
    );
    expect(compiled.ok).toBe(true);
  });
});
