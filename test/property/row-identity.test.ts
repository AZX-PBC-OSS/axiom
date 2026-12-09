import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { propertyOptions } from '../support/property.js';

/**
 * Row identity in a report.
 *
 * A per-row result is named by the row's natural key, never by its position: an array of unique
 * keys therefore produces exactly one result per key, whatever the array's length or order. A
 * duplicate key is a fact about the record, not an exception the evaluator throws: the report
 * states `ROW_IDENTITY` and keeps answering, because an engine that cannot name the row still
 * owes the host a report.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'property_row_identity',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      ],
    },
  ],
  rules: [
    {
      ruleId: 'r_qty',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_qty',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.qty',
      expr: {
        kind: 'compare',
        op: '>=',
        args: [
          { kind: 'path', path: '$it.f_qty' },
          { kind: 'literal', domain: 'integer', value: 0 },
        ],
      },
    },
  ],
};

/** A row over a unique key from a generated domain. */
const uniqueRows = fc
  .uniqueArray(fc.string({ minLength: 1, maxLength: 8 }), { maxLength: 6 })
  .chain((keys) =>
    fc
      .tuple(...keys.map((_key) => fc.record({ f_qty: fc.integer({ min: -3, max: 9 }) })))
      .map((quantities) =>
        keys.map((key, index) => ({ f_key: key, f_qty: quantities[index]?.f_qty ?? 0 })),
      ),
  );

describe('a row result names its natural key', () => {
  it('produces exactly one result per unique key, whatever the order', () => {
    fc.assert(
      fc.property(uniqueRows, (rows) => {
        const report = evaluate(SCHEMA, { values: { f_rows: rows } }, {});
        const keys = rows.map((row) => row.f_key);
        const reportedKeys = report.rules.flatMap((result) =>
          result.rowKey === undefined ? [] : [result.rowKey],
        );
        expect(report.diagnostics).toEqual([]);
        expect(report.rules).toHaveLength(rows.length);
        // One result per row, named by that row's natural key: with as many results as rows and a
        // key set equal to the record's, every key names exactly one result and no key is unstated.
        expect(new Set(reportedKeys)).toEqual(new Set(keys));
      }),
      propertyOptions(),
    );
  });

  it('states a duplicate as ROW_IDENTITY data rather than throwing', () => {
    const duplicate = fc
      .array(
        fc.record({
          f_key: fc.constantFrom('a', 'b'),
          f_qty: fc.integer({ min: -3, max: 9 }),
        }),
        { minLength: 2, maxLength: 6 },
      )
      .filter((rows) => new Set(rows.map((row) => row.f_key)).size < rows.length);
    fc.assert(
      fc.property(duplicate, (rows) => {
        let report: ReturnType<typeof evaluate> | undefined;
        expect(() => {
          report = evaluate(SCHEMA, { values: { f_rows: rows } }, {});
        }).not.toThrow();
        if (report === undefined) throw new Error('the evaluation produced no report');
        expect(report.diagnostics.map((diagnostic) => diagnostic.code)).toContain('ROW_IDENTITY');
        const keys = new Set<string>(rows.map((row) => row.f_key));
        for (const result of report.rules) {
          expect(result.rowKey === undefined || keys.has(String(result.rowKey))).toBe(true);
        }
      }),
      propertyOptions(),
    );
  });
});
