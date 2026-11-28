import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  artifactBehaviour,
  describeFormState,
  evaluate,
  evaluateReadiness,
  evaluateSubmission,
  submissionVerdict,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * A decimal field's `maxScale` is a declared fact, not a rule (`MODEL-2.1.27`).
 *
 * The bound counts the fractional digits the canonical decimal value carries: `1.25` has scale
 * two and `1.5` has scale one. A value with more fractional digits blocks the submission while
 * `report.status` stays the rules fold (`PASS`), exactly as an array outside `minItems`/`maxItems`
 * does. The artifact states the sentence the blocker carries, because the declaration requires
 * `maxScaleMessageKey` with `maxScale`.
 */

const MESSAGES = {
  'field.amount': { en: 'Amount' },
  'validate.amount_scale': { en: 'Use at most two decimal places.' },
};

function document(maxScale: number | undefined): Record<string, unknown> {
  return {
    schemaId: 's_decimal_max_scale',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      {
        fieldId: 'f_amount',
        primitive: 'decimal',
        control: 'decimal',
        labelKey: 'field.amount',
        ...(maxScale === undefined
          ? {}
          : { maxScale, maxScaleMessageKey: 'validate.amount_scale' }),
      },
    ],
    messages: MESSAGES,
  };
}

function compiled(maxScale = 2): CompiledSchema {
  const result = compile(JSON.stringify(document(maxScale)));
  if (!result.ok) {
    throw new Error(
      result.diagnostics.map((entry) => `${entry.path}: ${entry.code} ${entry.detail}`).join('\n'),
    );
  }
  return result.schema;
}

describe('a decimal maxScale inside an array row', () => {
  const ROW_DOCUMENT = {
    schemaId: 's_decimal_max_scale_rows',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [
          { fieldId: 'f_code', primitive: 'string', control: 'text', labelKey: 'field.code' },
          {
            fieldId: 'f_amount',
            primitive: 'decimal',
            control: 'decimal',
            labelKey: 'field.amount',
            maxScale: 2,
            maxScaleMessageKey: 'validate.amount_scale',
          },
        ],
      },
    ],
    messages: {
      'field.code': { en: 'Code' },
      'field.amount': { en: 'Amount' },
      'validate.amount_scale': { en: 'Use at most two decimal places.' },
    },
  };

  it('names the row whose value carries too many fractional digits', () => {
    const result = compile(JSON.stringify(ROW_DOCUMENT));
    if (!result.ok) {
      throw new Error(
        result.diagnostics.map((entry) => `${entry.path}: ${entry.detail}`).join('\n'),
      );
    }
    const input = { values: { f_rows: [{ f_code: 'r1', f_amount: '1.234' }] } };
    const readiness = evaluateReadiness(result.schema, input);
    expect(readiness.verdict).toBe('BLOCKED');
    expect(readiness.blockers).toEqual([
      {
        kind: 'scale',
        fieldId: 'f_amount',
        member: 'maxScale',
        limit: 2,
        scale: 3,
        value: '1.234',
        messageKey: 'validate.amount_scale',
        rowKey: 'r1',
      },
    ]);
  });
});

describe('a decimal field with maxScale', () => {
  it('compiles the member and its declared sentence onto the field', () => {
    const field = compiled().fields[0];
    expect(field).toMatchObject({
      fieldId: 'f_amount',
      primitive: 'decimal',
      maxScale: 2,
      maxScaleMessageKey: 'validate.amount_scale',
    });
  });

  it('keeps report.status PASS and blocks readiness above the bound', () => {
    const artifact = compiled();
    const input = { values: { f_amount: '1.234' } };
    const report = evaluate(artifact, input);
    const readiness = evaluateReadiness(artifact, input);

    expect(report.status).toBe('PASS');
    expect(readiness.verdict).toBe('BLOCKED');
    expect(readiness.ready).toBe(false);
    expect(readiness.blockers).toEqual([
      {
        kind: 'scale',
        fieldId: 'f_amount',
        member: 'maxScale',
        limit: 2,
        scale: 3,
        value: '1.234',
        messageKey: 'validate.amount_scale',
      },
    ]);
  });

  it('states the same blocker at every door that answers readiness', () => {
    const artifact = compiled();
    const input = { values: { f_amount: '1.234' } };
    const readiness = evaluateReadiness(artifact, input);
    const verdict = submissionVerdict(artifact, input);
    expect(verdict.outcome).toBe('BLOCKED');
    if (verdict.outcome !== 'BLOCKED') return;
    const boundary = evaluateSubmission(artifact, input);
    if (boundary.outcome === 'refused') throw new Error(JSON.stringify(boundary.refusal));

    expect(verdict.form.blockers).toEqual(readiness.blockers);
    expect(boundary.readiness).toEqual(readiness);
    expect(boundary.report.status).toBe('PASS');
  });

  it('answers SUBMIT at the bound and below it', () => {
    const artifact = compiled();
    for (const value of ['1.25', '1.5', '7']) {
      const readiness = evaluateReadiness(artifact, { values: { f_amount: value } });
      expect(readiness.verdict, value).toBe('SUBMIT');
      expect(readiness.blockers, value).toEqual([]);
    }
  });

  it('states the derived fact on the field state', () => {
    const state = describeFormState(compiled(), { values: { f_amount: '1.234' } });
    const field = state.fields.find((entry) => entry.fieldId === 'f_amount');
    expect(field?.decimalScale).toMatchObject({ kind: 'aboveMax', scale: 3, maxScale: 2 });
  });

  it('moves behaviorHash when the bound changes', () => {
    const two = artifactBehaviour(compiled(2)).behaviorHash;
    const three = artifactBehaviour(compiled(3)).behaviorHash;
    expect(three).not.toBe(two);
  });

  it('does not block a value the device may not read', () => {
    const artifact = compiled();
    const readiness = evaluateReadiness(artifact, {
      values: { f_amount: '1.234' },
      access: [{ fieldId: 'f_amount', access: 'masked' }],
    });
    expect(readiness.verdict).toBe('SUBMIT');
  });
});
