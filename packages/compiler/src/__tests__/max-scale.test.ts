import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { SchemaDiagnostic } from '@azx-pbc/axiom-compiler';

/**
 * `maxScale` is admitted on a `decimal` field and nowhere else (`MODEL-2.1.27`).
 *
 * A `money` field and a `quantity` field state their own `scale`; an `integer` carries no
 * fractional part; every other primitive holds no decimal. The refusal names the member, the
 * field's kind and the alternative the author meant, and a bound above the language's decimal
 * precision (34) is a compile diagnostic rather than a runtime surprise.
 */

function document(field: Record<string, unknown>): string {
  return JSON.stringify({
    schemaId: 's_max_scale',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [field],
    messages: {
      'validate.amount_scale': { en: 'Use at most two decimal places.' },
    },
  });
}

const DECIMAL = {
  fieldId: 'f_amount',
  primitive: 'decimal',
  control: 'decimal',
  maxScale: 2,
  maxScaleMessageKey: 'validate.amount_scale',
} as const;

function failure(field: Record<string, unknown>): readonly SchemaDiagnostic[] {
  const result = compile(document(field));
  if (result.ok) throw new Error('the document compiled but should have been refused');
  return result.diagnostics;
}

function refusalAt(diagnostics: readonly SchemaDiagnostic[], member: string): SchemaDiagnostic {
  const found = diagnostics.find((diagnostic) => diagnostic.path.endsWith(`.${member}`));
  if (found === undefined) {
    throw new Error(
      `no diagnostic at ${member}: ${diagnostics.map((entry) => `${entry.path} ${entry.detail}`).join(' | ')}`,
    );
  }
  return found;
}

describe('maxScale admission', () => {
  it('compiles a decimal declaration and carries the pair on the field', () => {
    const result = compile(document(DECIMAL));
    if (!result.ok) {
      throw new Error(
        result.diagnostics.map((entry) => `${entry.path}: ${entry.detail}`).join('\n'),
      );
    }
    expect(result.schema.fields[0]).toMatchObject({
      fieldId: 'f_amount',
      primitive: 'decimal',
      maxScale: 2,
      maxScaleMessageKey: 'validate.amount_scale',
    });
  });

  it.each([
    ['money', { primitive: 'money', control: 'money', currency: 'AUD', scale: 2 }, '`scale`'],
    ['quantity', { primitive: 'quantity', control: 'quantity', units: ['kg'] }, '`scale`'],
    ['integer', { primitive: 'integer', control: 'integer' }, 'no fractional part'],
    ['string', { primitive: 'string', control: 'text' }, '`decimal`'],
  ] as const)(
    'refuses the member on a %s field and names the alternative',
    (kind, domain, hint) => {
      const diagnostics = failure({
        fieldId: 'f_value',
        ...domain,
        maxScale: 2,
        maxScaleMessageKey: 'validate.amount_scale',
      });
      const refusal = refusalAt(diagnostics, 'maxScale');
      expect(refusal.code).toBe('SCHEMA_INVALID');
      expect(refusal.detail).toContain('`maxScale`');
      expect(refusal.detail).toContain(kind);
      expect(refusal.detail).toContain(hint);
    },
  );

  it('refuses a bound above the language decimal precision', () => {
    const diagnostics = failure({
      ...DECIMAL,
      maxScale: 35,
    });
    const refusal = refusalAt(diagnostics, 'maxScale');
    expect(refusal.code).toBe('SCHEMA_INVALID');
    expect(refusal.detail).toContain('34');
  });

  it('requires the sentence with the bound', () => {
    const diagnostics = failure({
      fieldId: 'f_amount',
      primitive: 'decimal',
      control: 'decimal',
      maxScale: 2,
    });
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'SCHEMA_INVALID',
        path: '$.fields[0]',
      }),
    );
  });

  it('refuses the sentence without the bound', () => {
    const diagnostics = failure({
      fieldId: 'f_amount',
      primitive: 'decimal',
      control: 'decimal',
      maxScaleMessageKey: 'validate.amount_scale',
    });
    expect(refusalAt(diagnostics, 'maxScaleMessageKey').detail).toContain('maxScale');
  });
});
