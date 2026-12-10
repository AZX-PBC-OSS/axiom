import { describe, expect, it } from 'vitest';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledRule, CompiledSchema } from '@azx-pbc/axiom-runtime';

/**
 * A legal row count above the engine's argument limit.
 *
 * An item rule answers once per row, and the report keeps every answer. Appending that array
 * with a spread passes one argument per row to `push`, which overflows the stack somewhere
 * above 125,000 rows — after every rule has already run and with a bare `RangeError` rather
 * than a report. The row cap the artifact declares is one million, so the cliff was inside
 * the range the contract calls legal.
 */

const FIELDS: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row_key' },
    fields: [
      { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    ],
  },
];

const ROW_RULE: CompiledRule = {
  ruleId: 'r_row',
  kind: 'validate',
  scope: 'item',
  fieldId: 'f_rows',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'validate.row',
  expr: {
    kind: 'compare',
    op: '>=',
    args: [
      { kind: 'path', path: '$it.f_qty' },
      { kind: 'literal', domain: 'integer', value: 0 },
    ],
  },
};

const SCHEMA: CompiledSchema = {
  schemaId: 'large_rows',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
  messages: { 'validate.row': { en: 'the row is negative' } },
  rules: [ROW_RULE],
};

describe('a legal row count above the argument limit', () => {
  // A hang guard, not a latency budget: 140,000 rows take about 23 s and 42 s under V8 coverage on
  // an idle host, so a 60 s bound reported a loaded runner as a hang.
  it('reports one result per row instead of overflowing the stack', { timeout: 180_000 }, () => {
    const rows = 140_000;
    const values = {
      f_rows: Array.from({ length: rows }, (_, index) => ({
        f_row_key: `r_${String(index)}`,
        f_qty: 1,
      })),
    };
    const report = evaluate(SCHEMA, { values }, {});
    expect(report.rules).toHaveLength(rows);
    expect(report.rules.every((result) => result.status === 'PASS')).toBe(true);
    expect(report.status).toBe('PASS');
    expect(report.diagnostics).toEqual([]);
  });

  it('reflects a failing row at the same size', { timeout: 180_000 }, () => {
    const rows = 140_000;
    const values = {
      f_rows: Array.from({ length: rows }, (_, index) => ({
        f_row_key: `r_${String(index)}`,
        f_qty: index === rows - 1 ? -1 : 1,
      })),
    };
    const report = evaluate(SCHEMA, { values }, {});
    expect(report.rules).toHaveLength(rows);
    expect(report.rules.at(-1)?.status).toBe('FAIL');
    expect(report.status).toBe('FAIL');
  });
});
