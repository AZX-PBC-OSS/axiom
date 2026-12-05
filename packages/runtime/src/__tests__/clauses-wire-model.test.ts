import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { AxiomError, toWireValue } from '@azx-pbc/axiom-runtime';
import type { CompiledField, WireDeclaration } from '@azx-pbc/axiom-runtime';

/**
 * The written contract for the wire primitives and governed annotations
 * (`spec/semantics/model-v1.md`) and for the reads a rule performs
 * (`spec/semantics/rules-v1.md`).
 *
 * The wire reader is the only constructor of a canonical value, so these cases read through it
 * rather than restating its branches.
 */

function refusalOf(read: () => unknown): AxiomError {
  try {
    read();
  } catch (error) {
    if (error instanceof AxiomError) return error;
    throw error;
  }
  throw new Error('the reader accepted a value the contract refuses');
}

function compiledField(document: unknown): CompiledField {
  const result = compile(JSON.stringify(document));
  if (!result.ok) {
    throw new Error(
      `the fixture did not compile: ${result.diagnostics
        .map((diagnostic) => `${diagnostic.code} ${diagnostic.path}`)
        .join(', ')}`,
    );
  }
  const field = result.schema.fields?.[0];
  if (field === undefined) throw new Error('the fixture declares no field');
  return field;
}

describe('wire primitive clauses', () => {
  it('[MODEL-2.1.2] boolean is exactly true or false', () => {
    const declaration: WireDeclaration = { primitive: 'boolean' };
    expect(toWireValue(true, '$.flag', declaration)).toBe(true);
    expect(toWireValue(false, '$.flag', declaration)).toBe(false);
    const refusal = refusalOf(() => toWireValue(1, '$.flag', declaration));
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('$.flag');
  });

  it('[MODEL-2.1.3] integer is a safe JSON integer, never a fractional or unsafe number', () => {
    const declaration: WireDeclaration = { primitive: 'integer' };
    expect(toWireValue(7, '$.count', declaration)).toBe(7);
    // A fractional JSON number and a negative zero are refused by the restricted profile before
    // the declaration sees them; an unsafe integer is refused by the integer declaration itself.
    expect(() => toWireValue(1.5, '$.count', declaration)).toThrow(/non-integer number/);
    expect(() => toWireValue(-0, '$.count', declaration)).toThrow(/negative zero/);
    expect(() => toWireValue(2 ** 53, '$.count', declaration)).toThrow(/safe integer/);
  });

  it('[MODEL-2.1.10] a record refuses a member its declaration does not name', () => {
    const declaration: WireDeclaration = {
      primitive: 'record',
      fields: [{ fieldId: 'f_known', primitive: 'string', control: 'text' }],
    };
    expect(toWireValue({ f_known: 'a' }, '$.record', declaration)).toEqual({ f_known: 'a' });
    const refusal = refusalOf(() => toWireValue({ f_other: 'a' }, '$.record', declaration));
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('$.record');
    expect(refusal.message).toContain('f_other');
  });

  it('[MODEL-2.1.25] address admits a missing postal code and refuses an empty one', () => {
    const declaration: WireDeclaration = { primitive: 'address' };
    const withoutPostalCode = { line1: '1 Main', city: 'Dublin', country: 'IE' };
    expect(toWireValue(withoutPostalCode, '$.f', declaration)).toEqual(withoutPostalCode);
    const withPostalCode = { ...withoutPostalCode, postalCode: 'D01 F5P2' };
    expect(toWireValue(withPostalCode, '$.f', declaration)).toEqual(withPostalCode);

    // An empty string is a value the host did not supply, not the absence of the member.
    const empty = refusalOf(() =>
      toWireValue({ ...withoutPostalCode, postalCode: '' }, '$.f', declaration),
    );
    expect(empty.path).toBe('$.f.postalCode');
    expect(empty.message).toContain('address.postalCode must not be empty');
    // The other required members keep their refusals, so optionality did not become laxity.
    const missingCountry = refusalOf(() =>
      toWireValue({ line1: '1 Main', city: 'Dublin' }, '$.f', declaration),
    );
    expect(missingCountry.message).toContain('missing required member "country"');
    const undeclared = refusalOf(() =>
      toWireValue({ ...withoutPostalCode, postcode: '1' }, '$.f', declaration),
    );
    expect(undeclared.message).toContain('undeclared member "postcode"');
  });

  it('[MODEL-2.1.6] date is a civil date with no time and no zone', () => {
    const declaration: WireDeclaration = { primitive: 'date' };
    expect(toWireValue('2026-02-28', '$.day', declaration)).toBe('2026-02-28');
    expect(() => toWireValue('2026-02-28T00:00:00Z', '$.day', declaration)).toThrow(
      /plain date|civil date/,
    );
    expect(() => toWireValue('2026-02-30', '$.day', declaration)).toThrow(/civil date/);
  });

  it('[MODEL-2.1.7] instant has exactly three fractional digits and a trailing Z', () => {
    const declaration: WireDeclaration = { primitive: 'instant' };
    expect(toWireValue('2026-01-01T00:00:00.000Z', '$.at', declaration)).toBe(
      '2026-01-01T00:00:00.000Z',
    );
    expect(() => toWireValue('2026-01-01T00:00:00Z', '$.at', declaration)).toThrow(/instant/);
  });

  it('[MODEL-2.1.11] an array declares fields or items, never both and never neither', () => {
    const both = compile(
      JSON.stringify({
        schemaId: 'array_both',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_list',
            primitive: 'array',
            fields: [{ fieldId: 'f_cell', primitive: 'string', control: 'text' }],
            items: { primitive: 'string' },
          },
        ],
        rules: [],
      }),
    );
    expect(both.ok).toBe(false);
    if (both.ok) return;
    expect(both.diagnostics[0]?.code).toBe('SCHEMA_INVALID');

    const neither = compile(
      JSON.stringify({
        schemaId: 'array_neither',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_list', primitive: 'array', control: 'multiselect' }],
        rules: [],
      }),
    );
    expect(neither.ok).toBe(false);
    if (neither.ok) return;
    expect(neither.diagnostics[0]?.code).toBe('SCHEMA_INVALID');
  });

  it('[MODEL-4.1.1] an array with a value domain declares no rowKey', () => {
    const result = compile(
      JSON.stringify({
        schemaId: 'array_value_domain',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_list',
            primitive: 'array',
            control: 'multiselect',
            items: { primitive: 'string' },
            options: [{ code: 'a', labelKey: 'm' }],
            rowKey: { mode: 'assigned' },
          },
        ],
        messages: { m: { en: 'A' } },
        rules: [],
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('SCHEMA_INVALID');
    expect(result.diagnostics[0]?.path).toBe('$.fields[0]');
  });

  it('[MODEL-3.1.7] descriptionKey and placeholderKey are message keys that must resolve', () => {
    for (const member of ['descriptionKey', 'placeholderKey']) {
      const result = compile(
        JSON.stringify({
          schemaId: 'presentation_keys',
          schemaVersion: 1,
          exprVersion: 1,
          fields: [
            { fieldId: 'f_note', primitive: 'string', control: 'text', [member]: 'missing' },
          ],
          rules: [],
        }),
      );
      expect(result.ok, member).toBe(false);
      if (result.ok) continue;
      expect(result.diagnostics[0]?.code).toBe('UNRESOLVED_MESSAGE_KEY');
      expect(result.diagnostics[0]?.path).toBe(`$.fields[0].${member}`);
    }
  });

  it('[MODEL-6.1.5] a params-less message slot must not interpolate an argument', () => {
    const result = compile(
      JSON.stringify({
        schemaId: 'params_less',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'm_label' }],
        messages: { m_label: { en: 'Hello {name}' } },
        rules: [],
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('MESSAGE_BINDING');
    expect(result.diagnostics[0]?.path).toBe('$.fields[0].labelKey');
    expect(result.diagnostics[0]?.detail).toContain('params');
  });

  it('[MODEL-7.1.1] values hold only canonical forms, and MODEL-7.1.2 refuses a non-canonical spelling', () => {
    // A JSON float is outside the canonical value tree; a decimal is carried as canonical text.
    const decimal: WireDeclaration = { primitive: 'decimal' };
    expect(() => toWireValue(1.5, '$.amount', decimal)).toThrow(/non-integer number/);
    const refusal = refusalOf(() => toWireValue('1.50', '$.amount', decimal));
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('$.amount');
    expect(refusal.message).toContain('not canonical decimal text');
  });
});

describe('annotation clauses', () => {
  it('[MODEL-5.1.1] annotations is closed', () => {
    const result = compile(
      JSON.stringify({
        schemaId: 'annotation_closed',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_note',
            primitive: 'string',
            control: 'text',
            annotations: { nope: true },
          },
        ],
        rules: [],
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('SCHEMA_INVALID');
    expect(result.diagnostics[0]?.path).toBe('$.fields[0].annotations.nope');
  });

  it('[MODEL-5.1.2] mergeClass and retentionClass are upper-case host-owned codes', () => {
    const field = compiledField({
      schemaId: 'annotation_codes',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_note',
          primitive: 'string',
          control: 'text',
          annotations: { mergeClass: 'INTERNAL', retentionClass: 'RETAIN_7' },
        },
      ],
      rules: [],
    });
    expect(field.annotations?.['mergeClass']).toBe('INTERNAL');
    expect(field.annotations?.['retentionClass']).toBe('RETAIN_7');

    const lower = compile(
      JSON.stringify({
        schemaId: 'annotation_codes',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_note',
            primitive: 'string',
            control: 'text',
            annotations: { mergeClass: 'internal' },
          },
        ],
        rules: [],
      }),
    );
    expect(lower.ok).toBe(false);
    if (lower.ok) return;
    expect(lower.diagnostics[0]?.path).toBe('$.fields[0].annotations.mergeClass');
  });

  it('[MODEL-5.1.3] the four booleans are preserved through compilation and do not decide evaluation', () => {
    const field = compiledField({
      schemaId: 'annotation_booleans',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_note',
          primitive: 'string',
          control: 'text',
          annotations: { pii: true, searchable: false, promote: true, deprecated: true },
        },
      ],
      rules: [],
    });
    expect(field.annotations).toEqual({
      pii: true,
      searchable: false,
      promote: true,
      deprecated: true,
    });
  });
});

describe('rule read clauses', () => {
  it('[RULES-1.1.7] reads[] includes every path read, directly or through a comprehension binder', () => {
    const result = compile(
      JSON.stringify({
        schemaId: 'reads_comprehension',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
          {
            fieldId: 'f_list',
            primitive: 'array',
            control: 'multiselect',
            rowKey: { mode: 'assigned' },
            items: { primitive: 'integer' },
          },
        ],
        messages: { m: { en: 'ok' } },
        rules: [
          {
            ruleId: 'r_sum',
            kind: 'validate',
            scope: 'field',
            fieldId: 'f_total',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm',
            expr: 'any(x in f_list: x > 0)',
          },
        ],
      }),
    );
    if (!result.ok) throw new Error('the fixture did not compile');
    expect(result.deps.rules[0]?.reads).toEqual([{ fieldId: 'f_list' }]);
  });

  it('[RULES-5.1.5] rule_ok names a declared rule, and a dangling reference is UNKNOWN_IDENTIFIER', () => {
    const result = compile(
      JSON.stringify({
        schemaId: 'rule_ok_reference',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text' }],
        messages: { m: { en: 'ok' } },
        primaryGateId: 'r_gate',
        rules: [
          {
            ruleId: 'r_gate',
            kind: 'gate',
            scope: 'record',
            evaluateOn: 'client',
            messageKey: 'm',
            gate: {
              hard: false,
              items: [{ itemId: 'i_check', messageKey: 'm', expr: 'true' }],
            },
            expr: 'rule_ok("r_missing")',
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0]?.code).toBe('UNKNOWN_IDENTIFIER');
    expect(result.diagnostics[0]?.path).toBe('$.rules[0].expr');
    expect(result.diagnostics[0]?.detail).toContain('r_missing');
  });
});
