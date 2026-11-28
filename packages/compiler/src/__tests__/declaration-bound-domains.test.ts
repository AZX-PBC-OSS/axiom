import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import type { CompiledRule } from '@azx-pbc/axiom-runtime';

/**
 * A `minimum`/`maximum` bound in the domains the metaschema admits but no form test covered:
 * money in its minor-unit number, and an instant in its fixed spelling.
 *
 * The emitter writes the literal in the field's own domain, so a money bound carries the
 * field's currency and scale and an instant carries the exact text. A bound that lost its
 * domain would either throw from inside the emitter or emit a decimal literal that the runtime
 * compares against a money value.
 */

interface BoundProbe {
  readonly field: Readonly<Record<string, unknown>>;
  readonly bound: string;
  readonly value: unknown;
  readonly op: '>=' | '<=';
}

function documentWith(field: Readonly<Record<string, unknown>>): string {
  return JSON.stringify({
    schemaId: 's_declared_bounds',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [field],
    messages: { 'm.low': { en: 'Too small.' }, 'm.high': { en: 'Too large.' } },
    rules: [],
  });
}

function compiledRule(field: Readonly<Record<string, unknown>>): CompiledRule {
  const compiled = compile(documentWith(field));
  if (!compiled.ok) {
    throw new Error(`expected the bound to compile:\n${JSON.stringify(compiled.diagnostics)}`);
  }
  const [rule] = compiled.schema.rules ?? [];
  if (rule === undefined) throw new Error('the declaration emitted no rule');
  return rule;
}

describe('a declared bound in each admitted domain', () => {
  const probes: readonly BoundProbe[] = [
    {
      field: {
        fieldId: 'f_total',
        primitive: 'money',
        currency: 'AUD',
        scale: 2,
        control: 'money',
        minimum: 100,
        minimumMessageKey: 'm.low',
      },
      bound: 'minimum',
      // A money bound is minor units, so the literal is the field's own currency and scale
      // around the amount the author wrote.
      value: { minor: '100', currency: 'AUD', scale: 2 },
      op: '>=',
    },
    {
      field: {
        fieldId: 'f_at',
        primitive: 'instant',
        control: 'datetime',
        maximum: '2026-07-01T09:30:00.000Z',
        maximumMessageKey: 'm.high',
      },
      bound: 'maximum',
      value: '2026-07-01T09:30:00.000Z',
      op: '<=',
    },
    {
      field: {
        fieldId: 'f_on',
        primitive: 'date',
        control: 'date',
        minimum: '2026-01-01',
        minimumMessageKey: 'm.low',
      },
      bound: 'minimum',
      value: '2026-01-01',
      op: '>=',
    },
  ];

  it.each(probes)(
    '$field.primitive $bound compiles to a comparison in its own domain',
    ({ field, value, op }: BoundProbe) => {
      const fieldId = String(field['fieldId']);
      expect(compiledRule(field)).toMatchObject({
        ruleId: `r_${fieldId}_${String(field['minimum'] !== undefined ? 'minimum' : 'maximum')}`,
        kind: 'validate',
        scope: 'field',
        fieldId,
        severity: 'block',
        evaluateOn: 'client',
        messageKey: String(field['minimumMessageKey'] ?? field['maximumMessageKey']),
        expr: {
          kind: 'or',
          args: [
            {
              kind: 'call',
              op: 'empty',
              args: [{ kind: 'path', path: fieldId }],
            },
            {
              kind: 'compare',
              op,
              args: [
                { kind: 'path', path: fieldId },
                { kind: 'literal', value },
              ],
            },
          ],
        },
      });
    },
  );

  it('writes a money bound with the round trip the runtime reads back', () => {
    // The literal's domain is `money`, not `decimal`: an artefact whose bound carried the
    // wrong domain would fail `toWireValue` at emission or compare two unlike domains at
    // evaluation. Asserting the domain separately keeps that failure attributable.
    const rule = compiledRule(probes[0]?.field ?? {});
    expect(rule.expr).toMatchObject({
      kind: 'or',
      args: [
        { kind: 'call', op: 'empty' },
        {
          kind: 'compare',
          args: [expect.anything(), { kind: 'literal', domain: 'money' }],
        },
      ],
    });
  });
});

describe('a bound without the message key that states it', () => {
  it('is refused by the metaschema before the emitter can mint an empty key', () => {
    // `checkDeclaredMessages` exists so the emitter never writes a validate rule whose
    // `messageKey` is empty. The metaschema states the key as required-when, so this is the
    // refusal an author actually meets; the emitter's guard is a second line that a validated
    // document cannot reach. This case pins the path an author is sent to.
    const compiled = compile(
      documentWith({
        fieldId: 'f_age',
        primitive: 'integer',
        control: 'integer',
        minimum: 18,
      }),
    );
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'SCHEMA_INVALID',
        path: '$.fields[0]',
        detail: 'the object must declare the required member `minimumMessageKey`',
      }),
    );
  });

  it('refuses a bound the field’s primitive cannot spell at all', () => {
    // The metaschema admits a bound only on integer, decimal, money, date and instant, so a
    // string field with `minimum` never reaches the emitter's default arm. This is the proof
    // that the arm is unreachable from a validated document, not a case the emitter must
    // handle for an author.
    const compiled = compile(
      documentWith({
        fieldId: 'f_name',
        primitive: 'string',
        control: 'text',
        minimum: 1,
        minimumMessageKey: 'm.low',
      }),
    );
    expect(compiled.ok).toBe(false);
    if (compiled.ok) return;
    expect(compiled.diagnostics.map((diagnostic) => diagnostic.path)).toContain(
      '$.fields[0].minimum',
    );
  });
});
