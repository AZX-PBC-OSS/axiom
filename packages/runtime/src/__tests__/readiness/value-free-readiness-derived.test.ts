import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { describeFormState, evaluateReadiness, valueFreeReadiness } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, ValueFreeReadiness } from '@azx-pbc/axiom-runtime';

/**
 * The projection reads the readiness answer the runtime actually produces.
 *
 * The exhaustive arm tables in `../value-free/` pin the closed allowlist against hand-built
 * inputs. This suite walks the real path a host walks: compile a document, evaluate a record
 * that fails readiness, and project the `Readiness` from `evaluateReadiness` and the
 * `FormState` from `describeFormState`, which structurally satisfies `Readiness`. The record
 * here holds values that would name a row and a decimal text on a log line, and the projected
 * JSON must carry none of them.
 */

const ROW_KEY = 'SECRET-ROW-KEY-r1';
const DECIMAL_TEXT = '1.234';
const NOTE_TEXT = "=cmd|' /C calc'!A0";

function compiled(): CompiledSchema {
  const document = {
    schemaId: 's_value_free_readiness',
    schemaVersion: 1,
    exprVersion: 1,
    locales: ['en'],
    defaultLocale: 'en',
    fields: [
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_rows',
        primitive: 'array',
        minItems: 2,
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_amount',
            primitive: 'decimal',
            control: 'decimal',
            maxScale: 2,
            maxScaleMessageKey: 'validate.amount_scale',
          },
        ],
      },
    ],
    messages: {
      'validate.amount_scale': { en: 'Use at most two decimal places.' },
    },
  };
  const result = compile(JSON.stringify(document));
  if (!result.ok) {
    throw new Error(
      result.diagnostics.map((entry) => `${entry.path}: ${entry.code} ${entry.detail}`).join('\n'),
    );
  }
  return result.schema;
}

function input(): { values: Record<string, unknown> } {
  return {
    values: {
      f_note: NOTE_TEXT,
      f_rows: [{ f_code: ROW_KEY, f_amount: DECIMAL_TEXT }],
    },
  };
}

describe('valueFreeReadiness projects the derived readiness answer', () => {
  it('accepts the Readiness from evaluateReadiness and the FormState from describeFormState', () => {
    const schema = compiled();
    const record = input();
    // FormState structurally satisfies Readiness, so one projector serves both doors.
    const projected: ValueFreeReadiness = valueFreeReadiness(describeFormState(schema, record, {}));
    expect(valueFreeReadiness(evaluateReadiness(schema, record, {}))).toStrictEqual(projected);
  });

  it('reports the blockers with the values and row names stripped', () => {
    const projected = valueFreeReadiness(evaluateReadiness(compiled(), input(), {}));
    expect(projected.verdict).toBe('BLOCKED');
    expect(projected.ready).toBe(false);
    expect(projected.hasDeferredChecks).toBe(false);
    expect(projected.undeterminedChecks).toStrictEqual([]);
    expect(projected.skippedChecks).toStrictEqual([]);
    // The scale blocker keeps its bound, its count and the artifact sentence; the decimal
    // text and the natural row key are values, so neither survives.
    expect(projected.blockers).toContainEqual({
      kind: 'scale',
      fieldId: 'f_amount',
      member: 'maxScale',
      limit: 2,
      scale: 3,
      messageKey: 'validate.amount_scale',
    });
    expect(projected.blockers).toContainEqual({
      kind: 'cardinality',
      fieldId: 'f_rows',
      bound: 'minItems',
      count: 1,
      limit: 2,
    });
    expect(projected.blockers).toHaveLength(2);
  });

  it('serializes to JSON that names no value the record holds', () => {
    const projected = valueFreeReadiness(evaluateReadiness(compiled(), input(), {}));
    const text = JSON.stringify(projected);
    expect(text).not.toContain(ROW_KEY);
    expect(text).not.toContain(DECIMAL_TEXT);
    expect(text).not.toContain(NOTE_TEXT);
  });
});
