import { describe, expect, it } from 'vitest';
import { describeFormState } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationInput, ExprNode } from '@azx-pbc/axiom-runtime';

/**
 * One item rule over a large array: the readiness fold must not pay rows × rows.
 *
 * `indexDerivedRules` used to ask `causeOf` once per report result, and `causeOf` walked every
 * `UndecidedBinding` the rule recorded for any row to find the one whose `rowKey` matches
 * (`eval/undecided.ts`). A rule that recorded one binding per row therefore cost
 * O(results × bindings) = O(rows²) on every derivation, and `readiness`/`getFormState` derive
 * once per commit. The causes and rule diagnostics are indexed once per derivation now, so both
 * cases below scale linearly with the row count.
 *
 * The two cases below differ in one thing only: whether the member the rule reads is held. Both
 * declare the same array, produce the same number of results and derive the same shape; the
 * undecided case is the one that records a binding per row. Measured on this tree at
 * `describeFormState`:
 *
 *   rows =  8,000  read held 189 ms   read absent (coalesced)  4,868 ms
 *   rows = 16,000  read held 275 ms   read absent             11,916 ms
 *   rows = 32,000  read held 570 ms   read absent             59,749 ms
 *
 * The held case is linear (32,000 rows in 570 ms); the absent case is quadratic (5.0× from
 * 16,000 to 32,000 rows). `eval/budget.ts` names twelve item rules over thirty thousand rows as
 * the realistic shape and a 100,000-row audit as its measured case, so this is the declared
 * scale rather than a hostile one, and the multiply is per rule.
 *
 * The bound below is a blow-up guard, not a latency target: it sits ~17× above the healthy time
 * for the same record and every row count in the range, so a linear implementation clears it by a
 * wide margin on a loaded runner while the quadratic one misses it by 3×. The control case is the
 * same record with a held member, which is the measurement the bound was chosen from. It is
 * charged in CPU milliseconds of this thread (`process.threadCpuUsage()`), so a runner that
 * oversubscribes the core makes the case wait without charging the wait to the fold: the property
 * is the work the derivation does, not the latency it sees.
 */

const ROWS = 20_000;

const integerLiteral = (value: number): ExprNode => ({
  kind: 'literal',
  domain: 'integer',
  value,
});

/** `$it.<member> >= 0`, or the same comparison over `coalesce($it.<member>, 0)`. */
function ruleExpression(member: string): ExprNode {
  const read: ExprNode = { kind: 'path', path: `$it.${member}` };
  return {
    kind: 'compare',
    op: '>=',
    args: [
      member === 'f_qty' ? read : { kind: 'coalesce', args: [read, integerLiteral(0)] },
      integerLiteral(0),
    ],
  };
}

/** One natural-keyed array of `ROWS` rows and one item rule over it. */
function form(member: string): {
  readonly compiled: CompiledSchema;
  readonly input: EvaluationInput;
} {
  return {
    compiled: {
      schemaId: `undecided_scale_${member}`,
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_head', primitive: 'string', control: 'text' },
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
          ruleId: 'r_001',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_qty',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.qty',
          expr: ruleExpression(member),
        },
      ],
      messages: {
        'validate.qty': {
          en: { source: 'qty', nodes: [{ kind: 'content', value: 'qty' }], locale: 'en' },
        },
      },
    },
    input: {
      values: {
        f_head: 'h',
        f_rows: Array.from({ length: ROWS }, (_unused, index) => ({
          f_key: `r_${String(index)}`,
          f_qty: index,
        })),
      },
      access: ['f_head', 'f_rows', 'f_key', 'f_qty'].map((fieldId) => ({
        fieldId,
        access: 'read_write' as const,
      })),
    },
  };
}

function deriveCpuMillis(member: string): number {
  const { compiled, input } = form(member);
  const started = process.threadCpuUsage();
  const state = describeFormState(compiled, input);
  const spent = process.threadCpuUsage(started);
  // Both records keep every row, so a slowdown is never a short-circuit, and the CPU figure is
  // what the case asserts on: a measurement that read no time would clear the bound vacuously.
  expect(state.fields.length).toBeGreaterThan(0);
  const millis = (spent.user + spent.system) / 1000;
  expect(millis).toBeGreaterThan(0);
  return millis;
}

describe('an item rule over a large array derives readiness in linear time', () => {
  it('is fast when the member the rule reads is held', () => {
    expect(deriveCpuMillis('f_qty')).toBeLessThan(5_000);
  }, 120_000);

  it('is fast when the member the rule reads is absent and a binding is recorded per row', () => {
    expect(deriveCpuMillis('f_missing')).toBeLessThan(5_000);
  }, 120_000);
});
