import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { artifactBehaviour, evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * The `slider` control and the presentation bounds it paints, `MODEL-2.1.16`.
 *
 * A slider's range is a property of the control, not a new decision: the declared `minimum`
 * and `maximum` still compile to the same guarded `validate` rules, and the compiled field
 * carries the numbers only so a renderer can paint the track. `behaviorHash` therefore does
 * not move when the hint travels.
 */

const BASE = { schemaId: 's_slider', schemaVersion: 1, exprVersion: 1 } as const;

function document(fields: readonly Record<string, unknown>[]): Record<string, unknown> {
  return {
    ...BASE,
    fields,
    messages: {
      'field.title': { en: 'Title' },
      'validate.range': { en: 'Outside the declared range.' },
    },
    rules: [],
  };
}

function diagnosticsOf(fields: readonly Record<string, unknown>[]): readonly string[] {
  const result = compile(JSON.stringify(document(fields)));
  return result.ok
    ? []
    : result.diagnostics.map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`);
}

function compiled(fields: readonly Record<string, unknown>[]): CompiledSchema {
  const result = compile(JSON.stringify(document(fields)));
  if (!result.ok) {
    throw new Error(
      `the fixture did not compile: ${result.diagnostics.map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`).join('; ')}`,
    );
  }
  return result.schema;
}

function fieldOf(schema: CompiledSchema, fieldId: string): CompiledField {
  const field = schema.fields.find((candidate) => candidate.fieldId === fieldId);
  if (field === undefined) throw new Error(`the artifact lost ${fieldId}`);
  return field;
}

/** An integer slider with both bounds and a message for each. */
function integerSlider(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    fieldId: 'f_score',
    primitive: 'integer',
    control: 'slider',
    minimum: 1,
    maximum: 5,
    minimumMessageKey: 'validate.range',
    maximumMessageKey: 'validate.range',
    labelKey: 'field.title',
    ...extra,
  };
}

describe('the slider control', () => {
  it('refuses a slider that states no bounds, naming the members and the alternatives', () => {
    const diagnostics = diagnosticsOf([
      integerSlider({
        minimum: undefined,
        maximum: undefined,
        minimumMessageKey: undefined,
        maximumMessageKey: undefined,
      }),
    ]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toContain('INVALID_CONTROL $.fields[0].control');
    expect(diagnostics[0]).toContain('no `minimum` or `maximum`');
    expect(diagnostics[0]).toContain('number controls that need no range');
  });

  it('refuses a slider that states only one bound', () => {
    const diagnostics = diagnosticsOf([
      integerSlider({ maximum: undefined, maximumMessageKey: undefined }),
    ]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toContain('INVALID_CONTROL $.fields[0].control');
    expect(diagnostics[0]).toContain('no `maximum`');
  });

  it('is admitted on an integer and on a decimal, and on no other primitive', () => {
    expect(
      diagnosticsOf([
        integerSlider(),
        {
          fieldId: 'f_weight',
          primitive: 'decimal',
          control: 'slider',
          minimum: '1.5',
          maximum: '9.5',
          minimumMessageKey: 'validate.range',
          maximumMessageKey: 'validate.range',
          labelKey: 'field.title',
        },
      ]),
    ).toEqual([]);
    const refused = diagnosticsOf([
      { fieldId: 'f_text', primitive: 'string', control: 'slider', labelKey: 'field.title' },
    ]);
    expect(refused).toHaveLength(1);
    expect(refused[0]).toContain('INVALID_CONTROL $.fields[0].control');
  });

  it('carries the bounds and step onto the compiled field', () => {
    const schema = compiled([integerSlider({ step: 1 })]);
    const field = fieldOf(schema, 'f_score');
    expect(field.minimum).toBe(1);
    expect(field.maximum).toBe(5);
    expect(field.step).toBe(1);
    const decimal = compiled([
      {
        fieldId: 'f_weight',
        primitive: 'decimal',
        control: 'slider',
        minimum: '1.5',
        maximum: '9.5',
        step: '0.5',
        minimumMessageKey: 'validate.range',
        maximumMessageKey: 'validate.range',
        labelKey: 'field.title',
      },
    ]);
    const weight = fieldOf(decimal, 'f_weight');
    expect(weight.minimum).toBe('1.5');
    expect(weight.maximum).toBe('9.5');
    expect(weight.step).toBe('0.5');
  });

  it('still compiles the bounds into rules and evaluates them', () => {
    const schema = compiled([integerSlider()]);
    const low = evaluate(schema, { values: { f_score: 0 } }, { tier: 'client' });
    expect(low.rules.find((rule) => rule.ruleId === 'r_f_score_minimum')?.status).toBe('FAIL');
    const high = evaluate(schema, { values: { f_score: 6 } }, { tier: 'client' });
    expect(high.rules.find((rule) => rule.ruleId === 'r_f_score_maximum')?.status).toBe('FAIL');
    const inside = evaluate(schema, { values: { f_score: 3 } }, { tier: 'client' });
    expect(inside.rules.find((rule) => rule.ruleId === 'r_f_score_minimum')?.status).toBe('PASS');
    expect(inside.rules.find((rule) => rule.ruleId === 'r_f_score_maximum')?.status).toBe('PASS');
  });

  it('carries temporal bounds without turning them into a control', () => {
    const schema = compiled([
      {
        fieldId: 'f_on',
        primitive: 'date',
        control: 'date',
        minimum: '2026-01-01',
        maximum: '2026-12-31',
        minimumMessageKey: 'validate.range',
        maximumMessageKey: 'validate.range',
        labelKey: 'field.title',
      },
      {
        fieldId: 'f_at',
        primitive: 'instant',
        control: 'datetime',
        minimum: '2026-01-01T00:00:00.000Z',
        maximum: '2026-12-31T23:59:59.999Z',
        minimumMessageKey: 'validate.range',
        maximumMessageKey: 'validate.range',
        labelKey: 'field.title',
      },
    ]);
    expect(fieldOf(schema, 'f_on').minimum).toBe('2026-01-01');
    expect(fieldOf(schema, 'f_at').maximum).toBe('2026-12-31T23:59:59.999Z');
  });

  it('refuses a step that is zero, negative or not of the field’s own kind', () => {
    expect(diagnosticsOf([integerSlider({ step: 0 })])).toEqual([
      expect.stringContaining('SCHEMA_INVALID $.fields[0].step'),
    ]);
    expect(diagnosticsOf([integerSlider({ step: -1 })])).toEqual([
      expect.stringContaining('SCHEMA_INVALID $.fields[0].step'),
    ]);
    expect(diagnosticsOf([integerSlider({ step: '1.5' })])).toEqual([
      expect.stringContaining('SCHEMA_INVALID $.fields[0].step'),
    ]);
    expect(
      diagnosticsOf([
        {
          fieldId: 'f_text',
          primitive: 'string',
          control: 'text',
          step: 1,
          labelKey: 'field.title',
        },
      ]),
    ).toEqual([expect.stringContaining('$.fields[0]')]);
  });

  it('keeps behaviorHash unchanged when the presentation hints travel', () => {
    const withHints = compiled([integerSlider({ step: 1 })]);
    const withoutHints: CompiledSchema = {
      ...withHints,
      fields: withHints.fields.map(
        ({ minimum: _minimum, maximum: _maximum, step: _step, ...rest }) => rest,
      ),
    };
    expect(artifactBehaviour(withoutHints).behaviorHash).toBe(
      artifactBehaviour(withHints).behaviorHash,
    );
    // The rules are the decision, so they still hash: the identity is the same, not absent.
    expect(artifactBehaviour(withHints).rules.map((rule) => rule.ruleId)).toEqual([
      'r_f_score_minimum',
      'r_f_score_maximum',
    ]);
  });
});
