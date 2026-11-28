import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  artifactBehaviour,
  canonicalizeRestricted,
  compareCodePoints,
  evaluate,
} from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationReport } from '@azx-pbc/axiom-runtime';

/**
 * The declaration order of gates and screens against what a report states about them.
 *
 * A gate's and a screen's identity is its rule's `ruleId`, so which entry a section reports
 * under, which gate a caller acts on when it names none, and what the artifact's behaviour is
 * are all facts that cannot depend on where in `rules` the author wrote the declaration. The
 * report's own `rules` list is emitted in `ruleId` order for the same reason, so a permutation
 * moves neither `behaviorHash` nor `reportHash`.
 */

const FIELDS: readonly Record<string, unknown>[] = [
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
];

const MESSAGES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'gate.blocked': { en: 'The gate is not satisfied.' },
  'gate.item': { en: 'The check did not pass.' },
  'screen.refer': { en: 'The record needs review.' },
};

const RULES: readonly Record<string, unknown>[] = [
  // One gate and one screen are server-evaluated, so each raises `DEFERRED_SERVER_CHECK` and
  // the report's diagnostics order takes part in the equality this property asserts. Without
  // them a permutation could leave the diagnostic sort untested.
  {
    ruleId: 'r_gate_first',
    kind: 'gate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'server',
    messageKey: 'gate.blocked',
    expr: 'f_flag',
    gate: {
      hard: false,
      items: [{ itemId: 'i_flag', expr: 'f_flag', messageKey: 'gate.item' }],
    },
  },
  {
    ruleId: 'r_screen_first',
    kind: 'screen',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'screen.refer',
    expr: 'f_amount > 10',
    referWhen: 'f_flag',
    reasons: [{ code: 'REVIEW_AMOUNT', messageKey: 'screen.refer', when: 'f_amount > 10' }],
  },
  {
    ruleId: 'r_gate_second',
    kind: 'gate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'gate.blocked',
    expr: 'true',
    gate: {
      hard: false,
      items: [{ itemId: 'i_amount', expr: 'f_amount > 10', messageKey: 'gate.item' }],
    },
  },
  {
    ruleId: 'r_screen_second',
    kind: 'screen',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'server',
    messageKey: 'screen.refer',
    expr: 'f_flag',
    referWhen: 'false',
  },
  {
    ruleId: 'r_gate_third',
    kind: 'gate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'gate.blocked',
    expr: 'true',
    gate: {
      hard: false,
      items: [{ itemId: 'i_note', expr: 'present(f_amount)', messageKey: 'gate.item' }],
    },
  },
];

const PRIMARY_GATE_ID = 'r_gate_second';
const PRIMARY_SCREEN_ID = 'r_screen_first';

function document(rules: readonly Record<string, unknown>[]): string {
  return JSON.stringify({
    schemaId: 'demo_section_order',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    messages: MESSAGES,
    primaryGateId: PRIMARY_GATE_ID,
    primaryScreenId: PRIMARY_SCREEN_ID,
    rules,
  });
}

function compiledOrThrow(rules: readonly Record<string, unknown>[]): CompiledSchema {
  const result = compile(document(rules));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

/** The report's rule results keyed by rule id, which is the order-free view of them. */
function rulesById(report: EvaluationReport): readonly string[] {
  return [...report.rules]
    .sort((left, right) => compareCodePoints(left.ruleId, right.ruleId))
    .map((result) => canonicalizeRestricted(result));
}

/** Every ordering of `items`, so a property over declarations is checked, not sampled. */
function permutations<T>(items: readonly T[]): readonly (readonly T[])[] {
  if (items.length === 0) return [[]];
  const [head, ...tail] = items;
  if (head === undefined) return [[]];
  return permutations(tail).flatMap((rest) =>
    Array.from({ length: rest.length + 1 }, (_unused, index) => [
      ...rest.slice(0, index),
      head,
      ...rest.slice(index),
    ]),
  );
}

describe('the order gates and screens are declared in', () => {
  const input = { values: { f_flag: false, f_amount: '11' } } as const;
  const baseline = compiledOrThrow(RULES);
  const baselineReport = evaluate(baseline, input, {});

  it('moves neither the behaviour hash nor a section, over every ordering of the declarations', () => {
    // Deferring one gate and one screen leaves the two rule results `DEFERRED` (neither `FAIL`
    // nor `UNKNOWN`), so the report's folded status is `DEFERRED`; every ordering keeps it.
    expect(baselineReport.status).toBe('DEFERRED');
    // Exhaustive, not sampled: five declarations have 5! = 120 orderings, and a regression
    // cannot hide behind a draw the generator happened not to make. The count is derived from
    // the declaration set, so a sixth rule enlarges the check instead of silently diluting it.
    const orderings = permutations(RULES);
    expect(orderings).toHaveLength(120);
    for (const shuffled of orderings) {
      const compiled = compiledOrThrow(shuffled);
      expect(artifactBehaviour(compiled).behaviorHash).toBe(
        artifactBehaviour(baseline).behaviorHash,
      );
      const report = evaluate(compiled, input, {});
      expect(canonicalizeRestricted(report.gates)).toBe(
        canonicalizeRestricted(baselineReport.gates),
      );
      expect(canonicalizeRestricted(report.screens)).toBe(
        canonicalizeRestricted(baselineReport.screens),
      );
      expect(report.primaryGateId).toBe(PRIMARY_GATE_ID);
      expect(report.primaryScreenId).toBe(PRIMARY_SCREEN_ID);
      expect(Object.keys(report.gates ?? {})).toEqual([
        'r_gate_first',
        'r_gate_second',
        'r_gate_third',
      ]);
      expect(Object.keys(report.screens ?? {})).toEqual(['r_screen_first', 'r_screen_second']);
      expect(rulesById(report)).toEqual(rulesById(baselineReport));
      // The two deferred rules put diagnostics in the report, so this equality covers the
      // diagnostic order as well as the keyed sections.
      expect(canonicalizeRestricted(report.diagnostics)).toBe(
        canonicalizeRestricted(baselineReport.diagnostics),
      );
      expect(report.diagnostics.map((diagnostic) => diagnostic.ruleId)).toEqual([
        'r_gate_first',
        'r_screen_second',
      ]);
      expect(report.reportHash).toBe(baselineReport.reportHash);
      expect(report.rules.map((result) => result.ruleId)).toEqual(
        baselineReport.rules.map((result) => result.ruleId),
      );
    }
  });
});
