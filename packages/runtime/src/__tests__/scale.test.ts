import { describe, expect, it } from 'vitest';
import {
  asAccessVersion,
  canonicalizeRestricted,
  copyRestricted,
  evaluate,
  parseRestrictedJson,
} from '@azx-pbc/axiom-runtime';
import { restrictedCanonicalizations } from '@azx-pbc/axiom-runtime/testing';
import type {
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationReport,
  ExprNode,
} from '@azx-pbc/axiom-runtime';

/**
 * Properties of the canonical/evaluation hot path that a timing test cannot state:
 *
 * - `setOwn` stores `__proto__` as data and every other name as a plain member, without
 *   changing the bytes or the descriptor a canonical copy has always carried.
 * - Sealing hashes the engine's own report through the trusted entry and freezes every node,
 *   so a second restricted canonicalisation, or a shallow freeze, fails here rather than in a
 *   stopwatch.
 * - Scale is a correctness property: the evaluator spends a visited-node budget and caps a
 *   comprehension's source, so a record that crossed either mid-run would decide its early
 *   rows and refuse its later ones. These tests pin the decisions by count, so a budget or
 *   cap change fails deterministically instead of surfacing as an operator's odd report.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

describe('canonical copy hot path', () => {
  it('keeps a member named __proto__ as data and never touches Object.prototype', () => {
    const parsed = parseRestrictedJson('{"__proto__":{"polluted":true},"a":1}');
    expect(isRecord(parsed)).toBe(true);
    if (!isRecord(parsed)) throw new Error('ingested document is not a record');
    expect(Object.hasOwn(parsed, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);

    const copied = copyRestricted(parsed);
    if (!isRecord(copied)) throw new Error('canonical copy is not a record');
    // The copy's prototype is still the plain one: `__proto__` is an own data member, not
    // the assignment that would have replaced the prototype with the member's value.
    expect(Object.getPrototypeOf(copied)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(copied, '__proto__')).toEqual({
      value: { polluted: true },
      writable: true,
      enumerable: true,
      configurable: true,
    });

    // `__proto__` sorts before `a` by UTF-16 code unit, so the member is emitted as data.
    expect(canonicalizeRestricted(parsed)).toBe('{"__proto__":{"polluted":true},"a":1}');
    expect(canonicalizeRestricted(copied)).toBe('{"__proto__":{"polluted":true},"a":1}');
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
  });

  it('keeps the canonical bytes and descriptor shape of a normal object', () => {
    const value = { b: [3, 2, 1], a: { c: 'x' } };
    expect(canonicalizeRestricted(value)).toBe('{"a":{"c":"x"},"b":[3,2,1]}');

    const copied = copyRestricted(value);
    if (!isRecord(copied)) throw new Error('canonical copy is not a record');
    // Plain assignment defines the same enumerable, writable, configurable data property
    // `Object.defineProperty` did, so nothing downstream can observe the faster path.
    expect(Object.getOwnPropertyDescriptor(copied, 'a')).toEqual({
      value: { c: 'x' },
      writable: true,
      enumerable: true,
      configurable: true,
    });
  });

  it('still refuses a duplicate member and an accessor', () => {
    expect(() => parseRestrictedJson('{"a":1,"a":2}')).toThrow(/duplicate object member "a"/);
    const withGetter = Object.defineProperty({}, 'x', { get: () => 1, enumerable: true });
    expect(() => copyRestricted(withGetter)).toThrow(/accessor/);
  });
});

const ROW_COUNT = 64;
const LARGE_ROW_COUNT = 4096;

const fieldPath = (path: string): ExprNode => ({ kind: 'path', path });
const int = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const compare = (op: '>' | '>=' | '==', left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op,
  args: [left, right],
});

/**
 * A 40-conjunct predicate: one `and` plus three visited nodes per comparison, so 121 nodes
 * per row (`collections.test.ts` uses the same shape at the node-budget boundary). At 4096
 * rows the item rule visits 4096 x 121 = 495,616 of the evaluator's 1,000,000-node budget,
 * half the headroom: halving the budget or doubling the rows crosses the cliff in this test.
 *
 * The final conjunct is the only one a row can fail, so every row pays the full predicate:
 * the count is a ceiling, not a best case.
 */
function rowPredicate(): ExprNode {
  const alwaysTrue = Array.from({ length: 39 }, () =>
    compare('>', fieldPath('$it.f_qty'), int(-1)),
  );
  return { kind: 'and', args: [...alwaysTrue, compare('>', fieldPath('$it.f_qty'), int(0))] };
}

/**
 * An array-scoped rule whose comprehension reads every row: 4096 elements sit inside the
 * 10,000-element cap, so the same run pins that a full-record fold is neither truncated nor
 * refused at this scale.
 */
function everyRowCounted(): ExprNode {
  return {
    kind: 'compare',
    op: '>=',
    args: [
      {
        kind: 'call',
        op: 'count_where',
        args: [
          {
            kind: 'comprehension',
            binder: { name: 'x' },
            source: fieldPath('f_rows'),
            predicate: compare('==', fieldPath('x.f_qty'), int(0)),
          },
        ],
      },
      int(1),
    ],
  };
}

function artifact(): CompiledSchema {
  const fields: readonly CompiledField[] = [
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
  const rules: readonly CompiledRule[] = [
    {
      ruleId: 'r_qty_positive',
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.qty_positive',
      expr: rowPredicate(),
    },
    {
      ruleId: 'r_counts_zero_rows',
      kind: 'validate',
      scope: 'array',
      fieldId: 'f_rows',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.zero_rows',
      expr: everyRowCounted(),
    },
  ];
  return { schemaId: 'scale_gate', schemaVersion: 1, exprVersion: 1, fields, rules };
}

/** Rows are generated by position, so the first N of a larger record are the N-row record. */
function rows(count: number): readonly Record<string, unknown>[] {
  return Array.from({ length: count }, (_, index) => ({
    f_row_key: `r_${String(index)}`,
    f_qty: index % 5 === 0 ? 0 : (index % 9) + 1,
  }));
}

function itemDecisions(
  report: EvaluationReport,
): readonly (readonly [string | number | undefined, string])[] {
  return report.rules
    .filter((result) => result.scope === 'item')
    .map((result) => [result.rowKey, result.status] as const);
}

function diagnosticCodes(report: EvaluationReport): readonly string[] {
  return report.diagnostics.map((diagnostic) => diagnostic.code);
}

describe('sealing', () => {
  // A report is hashed once and frozen once, at every node. Both facts are cheap to state and
  // expensive to lose: a mutable node lets a caller invalidate the binding, and a second
  // restricted canonicalisation of the engine's own tree is a copy and a walk per evaluation.

  it('returns a report frozen at every node', () => {
    const report = evaluate(artifact(), { values: { f_rows: rows(3) } }, {});
    const seen = new Set<object>();
    const walk = (value: unknown): void => {
      if (typeof value !== 'object' || value === null || seen.has(value)) return;
      seen.add(value);
      expect(Object.isFrozen(value)).toBe(true);
      for (const member of Object.values(value)) walk(member);
    };
    walk(report);
    // The walk reached the nested members a shallow freeze would leave writable.
    expect(seen.size).toBeGreaterThan(report.rules.length);
  });

  it('hashes a report without canonicalising it as untrusted input', () => {
    const compiled = artifact();
    const input = { values: { f_rows: rows(3) } };
    // The first evaluation derives the artifact's hashes; the second is the pass under test.
    evaluate(compiled, input, {});
    const before = restrictedCanonicalizations();
    const report = evaluate(compiled, input, {});
    // A diagnostic still canonicalises its own ranking token, so the count is a gate on the
    // artifact as much as on the seal: this one records none.
    expect(report.diagnostics).toEqual([]);
    expect(restrictedCanonicalizations() - before).toBe(0);
  });

  it('refuses an accessVersion the report cannot carry', () => {
    // `accessVersion` is the one host-supplied leaf of a report body, and the seal hashes the
    // body without re-validating it, so the value is bounded where it enters. `-0` is the case
    // a plain safe-integer check misses; a string is the case the report's own type forbids but
    // a JavaScript caller can still supply, and it would hash to the same bytes as `1`.
    expect(() =>
      evaluate(artifact(), { values: { f_rows: rows(3) } }, { accessVersion: 1.5 }),
    ).toThrow(/accessVersion must be a safe integer/);
    expect(() => asAccessVersion(-0)).toThrow(/accessVersion must be a safe integer/);
    expect(() => asAccessVersion('1')).toThrow(/accessVersion must be a safe integer/);
    expect(asAccessVersion(2)).toBe(2);
  });
});

describe('scale invariance', () => {
  it('decides the same rows and codes at 64 and 4096 rows with one artifact', () => {
    const compiled = artifact();
    const small = evaluate(compiled, { values: { f_rows: rows(ROW_COUNT) } }, {});
    const large = evaluate(compiled, { values: { f_rows: rows(LARGE_ROW_COUNT) } }, {});

    expect(itemDecisions(small)).toHaveLength(ROW_COUNT);
    expect(itemDecisions(large)).toHaveLength(LARGE_ROW_COUNT);

    // Same artifact, same leading rows: a mid-run node-budget or comprehension-cap refusal
    // would turn later rows UNKNOWN and record ENGINE_ERROR, so parity is the gate. The
    // report vocabulary is the runtime's (COST_BUDGET_EXCEEDED is a compile-time code), so a
    // cliff is read here as an undecided row, not as a budget code.
    expect(itemDecisions(large).slice(0, ROW_COUNT)).toEqual(itemDecisions(small));
    expect(diagnosticCodes(small)).toEqual([]);
    expect(diagnosticCodes(large)).toEqual([]);
    expect(itemDecisions(large).filter(([, status]) => status === 'UNKNOWN')).toHaveLength(0);
    expect(large.status).toBe(small.status);

    // Both outcomes occur, so the parity above compares a real decision, not a uniform one.
    const statuses = new Set(itemDecisions(small).map(([, status]) => status));
    expect(statuses).toEqual(new Set(['PASS', 'FAIL']));
    // Every fifth row fails only the last conjunct: 13 of the 64 generated rows.
    expect(itemDecisions(small).filter(([, status]) => status === 'FAIL')).toHaveLength(13);

    // The whole-list fold reads all 4096 rows at the larger scale and still passes, which
    // it could not do if the element cap or the node budget had cut the comprehension short.
    const arrayRule = large.rules.find((result) => result.ruleId === 'r_counts_zero_rows');
    expect(arrayRule?.status).toBe('PASS');
    expect(arrayRule?.rowKey).toBeUndefined();
  });

  it('decides twelve item rules over thirty thousand rows exactly as it decides twenty', {
    // A hang guard, not a latency budget: this case seals a 360,009-entry report twice, which
    // takes about 54 s under V8 coverage on an idle host and longer when the machine is shared.
    // The bound sits well above any observed run so a loaded runner reports a real hang instead
    // of a timeout; the assertion is a count, never a time.
    timeout: 180_000,
  }, () => {
    // The budget this pins is the one a single pass-wide counter broke: twelve rules over
    // 30,000 rows spent one rule's allowance and reported every later row `UNKNOWN`. Each
    // rule now spends its own allowance, scaled by the declared rows, so the answer is a
    // function of the row and never of how many rows came before it.
    const compiled = manyRuleArtifact();
    const small = evaluate(compiled, { values: { f_rows: rows(20) } }, {});
    const large = evaluate(compiled, { values: { f_rows: rows(30_000) } }, {});

    expect(itemDecisions(large)).toHaveLength(30_000 * 12);
    // Results are grouped by rule, so parity compares each rule's first twenty rows rather
    // than the first 240 entries of two differently sized reports.
    const perRule = (report: EvaluationReport): ReadonlyMap<string, readonly string[]> => {
      const byRule = new Map<string, string[]>();
      for (const result of report.rules) {
        if (result.scope !== 'item') continue;
        const seen = byRule.get(result.ruleId) ?? [];
        if (seen.length < 20) seen.push(`${String(result.rowKey)}:${result.status}`);
        byRule.set(result.ruleId, seen);
      }
      return byRule;
    };
    expect(perRule(large)).toEqual(perRule(small));
    expect(diagnosticCodes(small)).toEqual([]);
    expect(diagnosticCodes(large)).toEqual([]);
    expect(itemDecisions(large).filter(([, status]) => status === 'UNKNOWN')).toHaveLength(0);
    expect(large.status).toBe(small.status);

    // The simple whole-list aggregate is legal at 30,000 rows: the cap follows the declared
    // rows, so the aggregate is not refused on an artifact the item rules evaluate.
    const aggregate = large.rules.find((result) => result.ruleId === 'r_rows_counted');
    expect(aggregate?.status).toBe('PASS');
  });

  it('reports a budget refusal as its own code, with the limit it crossed', () => {
    // A rule whose per-row predicate costs more than the rows allow is refused rather than
    // truncated. The report states which budget was crossed, so an operator can tell a
    // hostile expression from a defective engine without reading the implementation.
    const predicate: ExprNode = {
      kind: 'and',
      args: Array.from({ length: 200 }, () => compare('>', fieldPath('$it.f_qty'), int(-1))),
    };
    const compiled: CompiledSchema = {
      schemaId: 'scale_budget',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          fields: [
            { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
            { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
          ],
        },
      ],
      rules: [
        {
          ruleId: 'r_expensive',
          kind: 'validate',
          scope: 'item',
          fieldId: 'f_rows',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.qty_positive',
          expr: predicate,
        },
      ],
    };
    const report = evaluate(compiled, { values: { f_rows: rows(5_000) } }, {});
    const refusals = report.diagnostics.filter(
      (diagnostic) => diagnostic.code === 'COST_BUDGET_EXCEEDED',
    );
    expect(refusals.length).toBeGreaterThan(0);
    expect(refusals[0]?.params).toMatchObject({ dimension: 'rule_nodes', limit: 1_000_000 });
    expect(diagnosticCodes(report)).not.toContain('ENGINE_ERROR');
    expect(report.status).toBe('UNKNOWN');
  });
});

/** Twelve item rules over one array, plus a simple aggregate over every row. */
function manyRuleArtifact(): CompiledSchema {
  const itemRules: readonly CompiledRule[] = Array.from({ length: 12 }, (_, index) => ({
    ruleId: `r_qty_above_${String(index)}`,
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_rows',
    severity: 'info',
    evaluateOn: 'client',
    messageKey: 'validate.qty_positive',
    expr: compare('>', fieldPath('$it.f_qty'), int(index % 4)),
  }));
  return {
    schemaId: 'scale_many_rules',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_key' },
        fields: [
          { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        ],
      },
    ],
    rules: [
      ...itemRules,
      {
        ruleId: 'r_rows_counted',
        kind: 'validate',
        scope: 'array',
        fieldId: 'f_rows',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.zero_rows',
        expr: compare(
          '>=',
          {
            kind: 'call',
            op: 'count_where',
            args: [
              {
                kind: 'comprehension',
                binder: { name: 'x' },
                source: fieldPath('f_rows'),
                predicate: compare('>=', fieldPath('x.f_qty'), int(0)),
              },
            ],
          },
          int(1),
        ),
      },
    ],
  };
}
