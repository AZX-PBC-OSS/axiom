import { describe, expect, it } from 'vitest';
import { createEngine, evaluate } from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  ExprNode,
} from '@azx-pbc/axiom-runtime';
import {
  BudgetExceededError,
  createEvaluationState,
  evaluateSuggestions,
  evaluationInputOf,
  parsedAccessOf,
} from '@azx-pbc/axiom-runtime/testing';

/**
 * An alternative's cost refusal belongs to one evaluation, not to the artifact.
 *
 * A refusal is produced while a rule's alternatives are evaluated on an isolate whose
 * diagnostics are discarded with it. It used to be parked in a module-level `WeakMap` keyed by
 * the artifact-owned `suggests` array, so a throw between the park and the flush would leave a
 * `COST_BUDGET_EXCEEDED` diagnostic waiting for the next evaluation of that rule in any session.
 * It is now returned with the alternatives and recorded by the result builder that owns it.
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const compare = (left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op: '>=',
  args: [left, right],
});

/** One predicate whose 200 conjuncts make a comprehension visit far more than one rule allows. */
const PREDICATE: ExprNode = {
  kind: 'and',
  args: Array.from({ length: 200 }, () => compare(path('row.f_line_qty'), integer(0))),
};

function integer(value: number): ExprNode {
  return { kind: 'literal', domain: 'integer', value };
}

/** One alternative that comprehends every line with the expensive predicate. */
const EXPENSIVE_VALUE: ExprNode = {
  kind: 'call',
  op: 'all',
  args: [
    {
      kind: 'comprehension',
      binder: { name: 'row' },
      source: path('f_lines'),
      predicate: PREDICATE,
    },
  ],
};

const NOTE: CompiledField = { fieldId: 'f_note', primitive: 'string', control: 'text' };
const ELIGIBLE: CompiledField = {
  fieldId: 'f_eligible',
  primitive: 'boolean',
  control: 'checkbox',
};
const LINES: CompiledField = {
  fieldId: 'f_lines',
  primitive: 'array',
  rowKey: { mode: 'natural', fieldId: 'f_key' },
  fields: [
    { fieldId: 'f_key', primitive: 'string', control: 'text' },
    { fieldId: 'f_line_qty', primitive: 'integer', control: 'integer' },
  ],
};
const PAD: CompiledField = {
  fieldId: 'f_pad',
  primitive: 'array',
  rowKey: { mode: 'natural', fieldId: 'f_pad_key' },
  fields: [{ fieldId: 'f_pad_key', primitive: 'string', control: 'text' }],
};

const RULE: CompiledRule = {
  ruleId: 'r_note_fails',
  kind: 'validate',
  scope: 'field',
  fieldId: 'f_note',
  severity: 'warn',
  evaluateOn: 'client',
  messageKey: 'm.note',
  expr: { kind: 'literal', domain: 'boolean', value: false },
  suggests: [
    {
      labelKey: 'm.alt.eligible',
      operations: [{ kind: 'value', ref: { fieldId: 'f_eligible' }, value: EXPENSIVE_VALUE }],
    },
  ],
};

function schema(): CompiledSchema {
  return {
    schemaId: 'alternative_budget_state',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [NOTE, ELIGIBLE, LINES, PAD],
    rules: [RULE],
  };
}

const OPEN: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };

function lines(count: number): readonly Record<string, unknown>[] {
  return Array.from({ length: count }, (_unused, index) => ({
    f_key: `r${String(index)}`,
    f_line_qty: 0,
  }));
}

function pad(count: number): readonly Record<string, unknown>[] {
  return Array.from({ length: count }, (_unused, index) => ({ f_pad_key: `p${String(index)}` }));
}

function accessEntries(): readonly { readonly fieldId: string; readonly access: 'read_write' }[] {
  return [
    { fieldId: 'f_note', access: 'read_write' },
    { fieldId: 'f_eligible', access: 'read_write' },
    { fieldId: 'f_lines', access: 'read_write' },
    { fieldId: 'f_key', access: 'read_write' },
    { fieldId: 'f_line_qty', access: 'read_write' },
    { fieldId: 'f_pad', access: 'read_write' },
    { fieldId: 'f_pad_key', access: 'read_write' },
  ];
}

const REFUSALS = (report: {
  readonly diagnostics: readonly { readonly code: string; readonly ruleId?: string }[];
}) => report.diagnostics.filter((diagnostic) => diagnostic.code === 'COST_BUDGET_EXCEEDED');

describe('an over-budget alternative returns its refusal with the answer', () => {
  it('returns the cost refusal instead of parking it on the artifact', () => {
    const state = createEvaluationState(
      schema(),
      evaluationInputOf(
        { values: { f_note: 'n', f_eligible: false, f_lines: lines(3_000) } },
        parsedAccessOf(undefined, accessEntries()),
      ),
      {},
    );

    const answer = evaluateSuggestions(state, RULE.suggests ?? [], undefined);

    // The refusal travels with the answer, so the result builder that owns the rule can record
    // it; nothing is left keyed by the artifact for a later evaluation to inherit.
    expect(answer.suggestions).toEqual([]);
    expect(answer.budgetError).toBeInstanceOf(BudgetExceededError);
  });
});

describe('each evaluation over one artifact carries only its own refusal', () => {
  it('states one refusal for a narrow record and none when the same rule has a wider budget', () => {
    const compiled = schema();
    const narrow = evaluate(compiled, {
      values: { f_note: 'n', f_eligible: false, f_lines: lines(3_000) },
      overlay: OPEN,
    });
    expect(REFUSALS(narrow)).toHaveLength(1);
    expect(REFUSALS(narrow)[0]?.ruleId).toBe('r_note_fails');
    // The rule still decided FAIL: a refused auxiliary alternative never un-decides the verdict.
    expect(narrow.rules.find((result) => result.ruleId === 'r_note_fails')?.status).toBe('FAIL');

    // The same artifact, evaluated with a record whose declared rows buy the rule a larger
    // allowance. It states no refusal: the first evaluation's refusal was not left behind.
    const wide = evaluate(compiled, {
      values: {
        f_note: 'n',
        f_eligible: false,
        f_lines: lines(3_000),
        f_pad: pad(20_000),
      },
      overlay: OPEN,
    });
    expect(REFUSALS(wide)).toEqual([]);
    expect(wide.rules.find((result) => result.ruleId === 'r_note_fails')?.suggestions).toHaveLength(
      1,
    );
  }, 120_000);

  it('keeps two sessions over one artifact apart', () => {
    const compiled = schema();
    const narrow = createEngine(compiled, {
      input: {
        values: { f_note: 'n', f_eligible: false, f_lines: lines(3_000) },
        overlay: OPEN,
      },
    });
    const wide = createEngine(compiled, {
      input: {
        values: {
          f_note: 'n',
          f_eligible: false,
          f_lines: lines(3_000),
          f_pad: pad(20_000),
        },
        overlay: OPEN,
      },
    });

    expect(REFUSALS(narrow.report())).toHaveLength(1);
    expect(REFUSALS(wide.report())).toEqual([]);
    // Reading the narrow report again states the same one, not a second inherited refusal.
    expect(REFUSALS(narrow.report())).toHaveLength(1);
  }, 120_000);
});

/** One item rule that fails on every row and offers a nested comprehension as its alternative. */
function deepItemRule(ruleId: string): CompiledRule {
  const predicate: ExprNode = {
    kind: 'call',
    op: 'all',
    args: [
      {
        kind: 'comprehension',
        binder: { name: 'outer_row' },
        source: path('f_pad'),
        predicate: {
          kind: 'call',
          op: 'all',
          args: [
            {
              kind: 'comprehension',
              binder: { name: 'inner_row' },
              source: path('f_pad'),
              predicate: { kind: 'literal', domain: 'boolean', value: true },
            },
          ],
        },
      },
    ],
  };
  return {
    ruleId,
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_lines',
    targetFieldId: 'f_line_qty',
    severity: 'warn',
    evaluateOn: 'client',
    messageKey: `m.${ruleId}`,
    expr: { kind: 'literal', domain: 'boolean', value: false },
    suggests: [
      {
        labelKey: `m.alt.${ruleId}`,
        operations: [{ kind: 'value', ref: { fieldId: 'f_eligible' }, value: predicate }],
      },
    ],
  };
}

describe('an over-budget alternative in two rules of one report', () => {
  it('states one refusal per rule, not one per failing row', () => {
    const compiled: CompiledSchema = {
      ...schema(),
      rules: [deepItemRule('r_line_a'), deepItemRule('r_line_b')],
    };
    // Two failing rows per rule: the alternative is attempted for every row, and the report must
    // still name each rule once rather than repeating the refusal per row.
    const report = evaluate(compiled, {
      values: {
        f_note: 'n',
        f_eligible: false,
        f_lines: lines(2),
        f_pad: pad(1_001),
      },
      overlay: OPEN,
    });
    const refusals = REFUSALS(report);
    expect(refusals).toHaveLength(2);
    expect(
      refusals.flatMap((entry) => (entry.ruleId === undefined ? [] : [entry.ruleId])).sort(),
    ).toEqual(['r_line_a', 'r_line_b']);
    // Both rules still decided FAIL on both rows: a refused auxiliary alternative never
    // un-decides a verdict that was already reached.
    for (const ruleId of ['r_line_a', 'r_line_b']) {
      const results = report.rules.filter((result) => result.ruleId === ruleId);
      expect(results).toHaveLength(2);
      expect(results.every((result) => result.status === 'FAIL')).toBe(true);
    }
  }, 120_000);
});

describe('the delivery resolver installation', () => {
  it('restores a scope installed before a later origin cannot name its rows', () => {
    const state = createEvaluationState(
      schema(),
      evaluationInputOf(
        { values: { f_note: 'n', f_eligible: false, f_lines: lines(1) } },
        parsedAccessOf(undefined, accessEntries()),
      ),
      {},
    );
    const element = { kind: 'value' as const, value: 1, domain: 'integer' as const };
    // A row scope states the resolver member explicitly: `withScopedDelivery` saves and restores
    // it, and an omitted member is not on the literal's inferred type to read back.
    const first = {
      name: '$it',
      elements: [element],
      origin: 'f_lines',
      index: 0,
      delivery: undefined,
    };
    const second = {
      name: '$it',
      elements: [element],
      origin: 'f_nowhere',
      index: 0,
      delivery: undefined,
    };
    state.evaluator.scopes.push(first, second);
    const firstBefore = first.delivery;
    const secondBefore = second.delivery;
    // `f_nowhere` names no declaration, so its key resolution raises the `AxiomError` the
    // resolver catches and fails closed on. That is the only refusal host input can produce
    // here: `rowKeysOf` raises `AxiomError` and nothing else, so no non-`AxiomError` is
    // reachable to leak a resolver through. The install loop is inside the same `try` as the
    // visit, and this proves every scope the loop recorded is restored after the call.
    evaluateSuggestions(state, [], undefined);
    expect(first.delivery).toBe(firstBefore);
    expect(second.delivery).toBe(secondBefore);
  });
});
