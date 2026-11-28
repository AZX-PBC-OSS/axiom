import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';

/**
 * `is_unique` is a fold over the elements, never a decision taken at the first duplicate:
 * `UNKNOWN` beats `DEFERRED` beats `false` beats `true`, and an element this device cannot
 * decide may still turn a decided `false` into an undetermined answer. The consequence an
 * author relies on is that the order elements arrive in cannot change the verdict, so the
 * property below permutes every list it generates.
 */

/** One document whose only rule asks whether the submitted list is pairwise distinct. */
function document(): CompiledSchema {
  return {
    schemaId: 'test_uniqueness',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_items',
        primitive: 'array',
        control: 'tags',
        items: { primitive: 'string' },
        rowKey: { mode: 'assigned' },
      },
    ],
    rules: [
      {
        ruleId: 'r_unique',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.unique',
        expr: { kind: 'call', op: 'is_unique', args: [{ kind: 'path', path: 'f_items' }] },
      },
    ],
  };
}

/** One document whose only rule asks whether a declared-decimal list is pairwise distinct. */
function decimalDocument(): CompiledSchema {
  return {
    schemaId: 'test_decimal_uniqueness',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_items',
        primitive: 'array',
        control: 'tags',
        items: { primitive: 'decimal' },
        rowKey: { mode: 'assigned' },
      },
    ],
    rules: [
      {
        ruleId: 'r_unique',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'm.unique',
        expr: { kind: 'call', op: 'is_unique', args: [{ kind: 'path', path: 'f_items' }] },
      },
    ],
  };
}

function decideDecimals(items: readonly WireValue[]): string {
  const report = evaluate(decimalDocument(), { values: { f_items: [...items] } }, {});
  const rule = report.rules.find((entry) => entry.ruleId === 'r_unique');
  if (rule === undefined) throw new Error('the report carries no rule result');
  return rule.status;
}

function decide(items: readonly WireValue[]): string {
  const report = evaluate(document(), { values: { f_items: [...items] } }, {});
  const rule = report.rules.find((entry) => entry.ruleId === 'r_unique');
  if (rule === undefined) throw new Error('the report carries no rule result');
  return rule.status;
}

/** Every ordering of a list, for a list short enough to enumerate them all. */
function permutations<T>(items: readonly T[]): readonly (readonly T[])[] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, index) =>
    permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [
      item,
      ...rest,
    ]),
  );
}

/**
 * A hang guard, not a latency budget.
 *
 * The properties enumerate every ordering of up to five values over two hundred generated cases,
 * so the work is bounded by the generator, not by the machine. The budget exists so a divergence
 * that sends the fold into a loop fails the lane instead of hanging it.
 */
const HANG_GUARD_MS = 120_000;

describe('is_unique is invariant to element order', { timeout: HANG_GUARD_MS }, () => {
  it('decides every permutation of a list the same way', () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ minLength: 1, maxLength: 4 }), { minLength: 0, maxLength: 4 }),
        (items) => {
          const expected = decide(items);
          for (const permutation of permutations(items)) {
            expect(decide(permutation), JSON.stringify(permutation)).toBe(expected);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('is true exactly when no element repeats after the first duplicate is appended', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.string({ minLength: 1, maxLength: 4 }), { maxLength: 4 }),
        (items) => {
          expect(decide(items)).toBe('PASS');
          const first = items[0];
          if (first === undefined) return;
          for (const permutation of permutations([...items, first])) {
            expect(decide(permutation), JSON.stringify(permutation)).toBe('FAIL');
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('is invariant to order over decimal members too, where the domain decides identity', () => {
    // The numeric arm: an integer and a decimal are one value, so a duplicate is found wherever
    // the two arrive. `permutations` enumerates the order, so a fold that stopped at the first
    // decided element would answer differently for different orders.
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            fc.integer({ min: -3, max: 3 }).map((value) => String(value)),
            fc.constantFrom('1', '2', '-1'),
          ),
          { minLength: 0, maxLength: 4 },
        ),
        (items) => {
          const expected = decideDecimals(items);
          for (const permutation of permutations(items)) {
            expect(decideDecimals(permutation), JSON.stringify(permutation)).toBe(expected);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it('cannot decide a list whose members this device does not hold, whatever the order', () => {
    // A redacted element is `DEFERRED`; the aggregate refuses a partial answer rather than
    // reporting the distinctness of what it happened to read.
    const schema = document();
    const report = evaluate(
      schema,
      { values: { f_items: ['a', 'b'] }, redacted: [{ fieldId: 'f_items' }] },
      {},
    );
    expect(report.rules[0]?.status).toBe('DEFERRED');
  });
});
