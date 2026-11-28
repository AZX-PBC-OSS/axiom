import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, Diagnostic } from '@azx-pbc/axiom-runtime';

/**
 * A context root declares its value domain, `CTX-3.1.6` and `MODEL-2.1.21`.
 *
 * Context is the channel for host-supplied facts — a policy cap, a weight, an SLA — so a root
 * whose domain the artifact cannot state is a claim it cannot enforce: a `quantity` root that
 * declared no units accepted `lb` under a `kg` domain, and a `money` root accepted any currency.
 * The four domain members travel on the root exactly as they travel on a field or an item, the
 * compiler types the root with them, and the reader refuses a value outside them at its own
 * path.
 */

const MESSAGES = { m: { en: 'ok' } } as const;

function document(context: unknown, expr: unknown): string {
  return JSON.stringify({
    schemaId: 's_context_domains',
    schemaVersion: 1,
    exprVersion: 1,
    messages: MESSAGES,
    fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
    context,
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
  });
}

/** The whole-root presence question, a boolean that reads the value. */
const PRESENT = (path: string): unknown => ({
  kind: 'call',
  op: 'present',
  args: [{ kind: 'path', path }],
});

function diagnosticsOf(source: string): readonly SchemaDiagnostic[] {
  const result = compile(source);
  if (result.ok) throw new Error('the document compiled when it should have been refused');
  return result.diagnostics;
}

function compiledOrThrow(source: string): CompiledSchema {
  const result = compile(source);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.schema;
}

/** The engine errors a report recorded, as the data a host logs. */
function engineErrors(
  schema: CompiledSchema,
  context: Record<string, unknown>,
): readonly Diagnostic[] {
  const report = evaluate(schema, { values: { f_note: 'x' }, context }, {});
  return report.diagnostics.filter((diagnostic) => diagnostic.code === 'ENGINE_ERROR');
}

describe('a quantity context root declares its unit domain and scale', () => {
  it('refuses a quantity root with no units, naming the member to add', () => {
    const [diagnostic] = diagnosticsOf(
      document({ roots: [{ path: 'weight', primitive: 'quantity' }] }, PRESENT('context.weight')),
    );
    expect(diagnostic?.code).toBe('SCHEMA_INVALID');
    expect(diagnostic?.path).toBe('$.context.roots[0].units');
    expect(diagnostic?.detail).toContain('units');
  });

  it('reads a value inside the declared domain', () => {
    const schema = compiledOrThrow(
      document(
        {
          roots: [{ path: 'weight', primitive: 'quantity', units: ['kg'], scale: 2 }],
        },
        PRESENT('context.weight'),
      ),
    );
    expect(engineErrors(schema, { weight: { value: '1.5', unit: 'kg' } })).toEqual([]);
  });

  it('refuses a unit the root does not admit, at the value member', () => {
    const schema = compiledOrThrow(
      document(
        {
          roots: [{ path: 'weight', primitive: 'quantity', units: ['kg'], scale: 2 }],
        },
        PRESENT('context.weight'),
      ),
    );
    const [refusal] = engineErrors(schema, { weight: { value: '1', unit: 'lb' } });
    expect(String(refusal?.params?.['detail'])).toContain(
      'unit lb is not one of the declared units kg',
    );
  });

  it('refuses more fractional digits than the declared scale', () => {
    const schema = compiledOrThrow(
      document(
        {
          roots: [{ path: 'weight', primitive: 'quantity', units: ['kg'], scale: 2 }],
        },
        PRESENT('context.weight'),
      ),
    );
    const [refusal] = engineErrors(schema, { weight: { value: '1.555', unit: 'kg' } });
    expect(String(refusal?.params?.['detail'])).toContain('3 fractional digits');
  });
});

describe('a money context root declares its currency and scale', () => {
  it('refuses a money root that states only one of the pair', () => {
    const [diagnostic] = diagnosticsOf(
      document(
        { roots: [{ path: 'cap', primitive: 'money', currency: 'AUD' }] },
        PRESENT('context.cap'),
      ),
    );
    expect(diagnostic?.code).toBe('SCHEMA_INVALID');
    expect(diagnostic?.path).toBe('$.context.roots[0]');
    expect(String(diagnostic?.detail)).toMatch(/currency.*scale|scale.*currency/);
  });

  it('reads a value of the declared currency and scale', () => {
    const schema = compiledOrThrow(
      document(
        { roots: [{ path: 'cap', primitive: 'money', currency: 'AUD', scale: 2 }] },
        PRESENT('context.cap'),
      ),
    );
    expect(engineErrors(schema, { cap: { minor: '100', currency: 'AUD', scale: 2 } })).toEqual([]);
  });

  it('refuses a value in another currency', () => {
    const schema = compiledOrThrow(
      document(
        { roots: [{ path: 'cap', primitive: 'money', currency: 'AUD', scale: 2 }] },
        PRESENT('context.cap'),
      ),
    );
    const [refusal] = engineErrors(schema, { cap: { minor: '100', currency: 'NZD', scale: 2 } });
    expect(String(refusal?.params?.['detail'])).toContain('currency NZD');
    expect(String(refusal?.params?.['detail'])).toContain('AUD');
  });
});

describe('a duration context root declares its unit', () => {
  it('refuses a value in a unit the root does not state', () => {
    const schema = compiledOrThrow(
      document(
        { roots: [{ path: 'sla', primitive: 'duration', unit: 'hours' }] },
        PRESENT('context.sla'),
      ),
    );
    const [refusal] = engineErrors(schema, { sla: { amount: 30, unit: 'minutes' } });
    expect(String(refusal?.params?.['detail'])).toContain('duration unit minutes');
    expect(String(refusal?.params?.['detail'])).toContain('hours');
  });
});
