import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import {
  canonicalizeRestricted,
  evaluate,
  evaluateGate,
  gateItemsOf,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  Outcome,
} from '@azx-pbc/axiom-runtime';

/**
 * `is_relevant(p)` and the `visible` rules that decide it and
 * relevance is false for a field the overlay masks or hides *and* for a
 * field a `visible` rule decided `FAIL`. An undecided rule leaves the field visible, because
 * hiding is never used to make an undetermined value disappear.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'relevance_schema',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    { fieldId: 'f_a', primitive: 'string', control: 'text' },
    { fieldId: 'f_b', primitive: 'string', control: 'text' },
    { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
    { fieldId: 'f_gate', primitive: 'boolean', control: 'checkbox' },
    {
      fieldId: 'f_address',
      primitive: 'record',
      fields: [{ fieldId: 'f_street', primitive: 'string', control: 'text' }],
    },
    {
      fieldId: 'f_lines',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row' },
      fields: [
        { fieldId: 'f_row', primitive: 'string', control: 'text' },
        { fieldId: 'f_line_note', primitive: 'string', control: 'text' },
      ],
    },
  ],
  primaryGateId: 'r_gate',
  rules: [],
};

function visibleRule(
  fieldId: string,
  expr: CompiledRule['expr'],
  extra: Partial<CompiledRule> = {},
): CompiledRule {
  return {
    ruleId: `r_visible_${fieldId}`,
    kind: 'visible',
    scope: 'field',
    fieldId,
    severity: 'block',
    evaluateOn: 'client',
    expr,
    ...extra,
  } as CompiledRule;
}

/** The rule asking the relevance question, so the answer reaches the report as an outcome. */
const RELEVANCE_CHECK: CompiledRule = {
  ruleId: 'r_check_relevance',
  kind: 'validate',
  scope: 'field',
  fieldId: 'f_a',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'validate.relevance',
  expr: { kind: 'call', op: 'is_relevant', args: [{ kind: 'path', path: 'f_b' }] },
} as CompiledRule;

function relevance(rules: readonly CompiledRule[], input: EvaluationInput): Outcome {
  const report = evaluate({ ...SCHEMA, rules: [RELEVANCE_CHECK, ...rules] }, input, {});
  const result = report.rules.find((entry) => entry.ruleId === RELEVANCE_CHECK.ruleId);
  if (result === undefined) throw new Error('the relevance check rule produced no result');
  return result.status;
}

function isRelevant(
  rules: readonly CompiledRule[],
  input: EvaluationInput = { values: {} },
): boolean {
  return relevance(rules, input) === 'PASS';
}

describe('a visible rule decides relevance', () => {
  const PASSES: CompiledRule['expr'] = { kind: 'literal', domain: 'boolean', value: true };
  const FAILS: CompiledRule['expr'] = { kind: 'literal', domain: 'boolean', value: false };
  /** A rule whose field the record does not hold is `UNKNOWN`, which must not hide. */
  const UNDECIDED: CompiledRule['expr'] = { kind: 'path', path: 'f_flag' };
  it.each([
    [
      'a rule that passes',
      { kind: 'path', path: 'f_flag' } as const,
      { values: { f_flag: true } },
      true,
    ],
    [
      'a rule that fails',
      { kind: 'path', path: 'f_flag' } as const,
      { values: { f_flag: false } },
      false,
    ],
    // an undecided rule fails visible rather than hiding the field.
    [
      'a rule whose reading is missing',
      { kind: 'path', path: 'f_flag' } as const,
      { values: {} },
      true,
    ],
    [
      'a rule whose reading is redacted',
      { kind: 'path', path: 'f_flag' } as const,
      { values: { f_flag: true }, redacted: [{ fieldId: 'f_flag' }] },
      true,
    ],
  ])('%s leaves the field relevant=%j', (_name, expr, input, expected) => {
    expect(isRelevant([visibleRule('f_b', expr)], input as EvaluationInput)).toBe(expected);
  });

  it('leaves a field with no visible rule relevant', () => {
    expect(isRelevant([])).toBe(true);
    expect(
      isRelevant([visibleRule('f_a', { kind: 'literal', domain: 'boolean', value: false })]),
    ).toBe(true);
  });

  it.each([
    ['both pass', [PASSES, PASSES], true],
    ['the first fails', [FAILS, PASSES], false],
    ['the second fails', [PASSES, FAILS], false],
    ['both fail', [FAILS, FAILS], false],
    // an undecided rule never hides, and it does not excuse one that failed.
    ['one is undecided beside a pass', [UNDECIDED, PASSES], true],
    ['one is undecided beside a fail', [UNDECIDED, FAILS], false],
  ])('%s leaves the field relevant=%j', (_name, exprs, expected) => {
    // A field may carry more than one `visible` rule, and makes every one of
    // them a voice: a single decided `FAIL` hides the field whatever the others answered.
    const rules = (exprs as readonly CompiledRule['expr'][]).map((expr, index) =>
      visibleRule('f_b', expr, { ruleId: `r_visible_b_${String(index)}` }),
    );
    expect(isRelevant(rules)).toBe(expected);
  });

  it('hides what a hidden container holds', () => {
    const rules = [visibleRule('f_address', { kind: 'literal', domain: 'boolean', value: false })];
    const memberCheck: CompiledRule = {
      ...RELEVANCE_CHECK,
      ruleId: 'r_check_member',
      expr: {
        kind: 'call',
        op: 'is_relevant',
        args: [{ kind: 'path', path: 'f_address.f_street' }],
      },
    } as CompiledRule;
    const report = evaluate({ ...SCHEMA, rules: [...rules, memberCheck] }, { values: {} }, {});
    expect(report.rules.find((result) => result.ruleId === memberCheck.ruleId)?.status).toBe(
      'FAIL',
    );
  });

  it('hides the fields an item of a hidden array carries', () => {
    // states the cascade for a container of rows as well as for a record, and
    // makes the same rules answer relevance: the expression seam and the
    // projection must not disagree about a member a hidden array carries.
    const hiding = visibleRule('f_lines', { kind: 'literal', domain: 'boolean', value: false });
    const memberCheck: CompiledRule = {
      ...RELEVANCE_CHECK,
      ruleId: 'r_check_item_member',
      expr: {
        kind: 'call',
        op: 'is_relevant',
        args: [{ kind: 'path', path: 'f_lines.f_line_note' }],
      },
    } as CompiledRule;
    const report = evaluate(
      { ...SCHEMA, rules: [hiding, memberCheck] },
      { values: { f_lines: [{ f_row: 'r_1', f_line_note: 'one' }] } },
      {},
    );
    expect(report.rules.find((result) => result.ruleId === memberCheck.ruleId)?.status).toBe(
      'FAIL',
    );
  });

  it('keeps access the stricter question', () => {
    const rules = [visibleRule('f_b', { kind: 'literal', domain: 'boolean', value: true })];
    expect(isRelevant(rules, { values: {}, access: [{ fieldId: 'f_b', access: 'masked' }] })).toBe(
      false,
    );
  });

  it('leaves a field visible when its own visible rule asks about it', () => {
    // The rule and the question are about one field, so the rule meets the cycle guard while
    // it is in progress and answers visible rather than looping or raising.
    const selfReferential = visibleRule('f_b', {
      kind: 'call',
      op: 'is_relevant',
      args: [{ kind: 'path', path: 'f_b' }],
    });
    expect(isRelevant([selfReferential])).toBe(true);
  });

  it.each(['preserve', 'exclude'] as const)(
    'passes a visible rule that reads its own target under onHide: %s',
    (onHide) => {
      // Reading the field is what triggers the disclosure-taint question, and under `exclude`
      // that question used to re-enter the rule through the cycle guard. The document's
      // hiding policy must not turn a passing record into `UNKNOWN` with an `ENGINE_ERROR`.
      const compiled = compile(
        JSON.stringify({
          schemaId: 'visible_self_read',
          schemaVersion: 1,
          exprVersion: 1,
          onHide,
          fields: [{ fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' }],
          messages: {},
          rules: [
            {
              ruleId: 'r_visible',
              kind: 'visible',
              scope: 'field',
              fieldId: 'f_flag',
              evaluateOn: 'client',
              expr: 'f_flag',
            },
          ],
        }),
      );
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
      const report = evaluate(compiled.schema, { values: { f_flag: true } }, {});
      expect(report.rules[0]?.status).toBe('PASS');
      expect(report.diagnostics).toEqual([]);
      expect(report.status).toBe('PASS');
    },
  );

  it('defers a server-tier visible rule on the client, which leaves the field visible', () => {
    const serverRule = visibleRule(
      'f_b',
      { kind: 'literal', domain: 'boolean', value: false },
      { evaluateOn: 'server' },
    );
    expect(isRelevant([serverRule])).toBe(true);
  });

  it('reports a visible rule once, at its own scope, when a row asks about it', () => {
    // An item-scope rule asking `is_relevant` pulls its field's `visible` rule into the same
    // pass. That rule is a field-scope rule, so its result names no row even
    // though a row was in force when it was evaluated.
    const itemCheck: CompiledRule = {
      ...RELEVANCE_CHECK,
      ruleId: 'r_check_row',
      scope: 'item',
      fieldId: 'f_lines',
      expr: {
        kind: 'call',
        op: 'is_relevant',
        args: [{ kind: 'path', path: 'f_b' }],
      },
    } as CompiledRule;
    const hide = visibleRule('f_b', { kind: 'path', path: 'f_flag' });
    const report = evaluate(
      { ...SCHEMA, rules: [itemCheck, hide] },
      {
        values: {
          f_flag: false,
          f_lines: [{ f_row: 'r1' }, { f_row: 'r2' }],
        },
      },
      {},
    );
    const visible = report.rules.filter((result) => result.ruleId === hide.ruleId);
    expect(visible).toHaveLength(1);
    expect(visible[0]?.rowKey).toBeUndefined();
    expect(visible[0]?.status).toBe('FAIL');
    const rows = report.rules.filter((result) => result.ruleId === itemCheck.ruleId);
    expect(rows.map((result) => result.rowKey)).toEqual(['r1', 'r2']);
    expect(rows.map((result) => result.status)).toEqual(['FAIL', 'FAIL']);
  });
});

describe('a circular pair of visible rules', () => {
  // Two `visible` rules that ask about each other have no consistent answer. The documented
  // fail-open rule decides one of them, and the engine fixes which one in `ruleId` order
  // before any other rule runs, so declaration order cannot change a verdict, a hidden
  // field, a submission or the report hash (`RULES-2.1.12`). Failing open is the contract,
  // not a refusal: neither rule records an engine error.
  const circularRules = [
    {
      ruleId: 'r_visible_a',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_a',
      evaluateOn: 'client',
      expr: 'is_relevant(f_b)',
    },
    {
      ruleId: 'r_visible_b',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_b',
      evaluateOn: 'client',
      expr: 'not is_relevant(f_a)',
    },
    {
      ruleId: 'r_check_relevance',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_a',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.relevance',
      expr: 'is_relevant(f_b)',
    },
  ];

  function compiledPair(rules: readonly unknown[]) {
    const compiled = compile(
      JSON.stringify({
        schemaId: 'circular_visibility',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          { fieldId: 'f_a', primitive: 'string', control: 'text' },
          { fieldId: 'f_b', primitive: 'string', control: 'text' },
        ],
        messages: { 'validate.relevance': { en: 'relevance' } },
        rules,
      }),
    );
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    return compiled.schema;
  }

  it('leaves both fields visible, records no refusal and answers the same in either order', () => {
    const forward = evaluate(compiledPair(circularRules), { values: { f_a: 'x', f_b: 'y' } }, {});
    const reversed = evaluate(
      compiledPair([...circularRules].reverse()),
      { values: { f_a: 'x', f_b: 'y' } },
      {},
    );

    // The pair is asymmetric on purpose: one side negates the other's relevance, so an
    // engine that decided the pair by declaration order would answer `PASS`/`FAIL` one way
    // and `FAIL`/`FAIL` the other.
    expect(forward.diagnostics).toEqual([]);
    expect(forward.rules.map((rule) => rule.status)).toEqual(['FAIL', 'FAIL', 'FAIL']);
    // The declaration order is the only difference between the two documents, so the report
    // bytes and the hash they produce must be the same.
    expect(canonicalizeRestricted(forward)).toBe(canonicalizeRestricted(reversed));
    expect(forward.reportHash).toBe(reversed.reportHash);
  });
});

/**
 * A `visible` rule evaluated to answer `is_relevant` records its own diagnostics — an
 * `ACCESS_DENIED` for a read this device could not make, for instance. Those belong to that
 * rule's evaluation, not to the rule that asked, so they must not reach the report sections a
 * gate and a screen build out of the diagnostics raised during their own body: the read-only
 * policy would otherwise turn the same record into `BLOCKED` or `OPEN` depending only on where
 * the `visible` rule sits in the declaration order.
 */
describe('a visible rule pulled in by a question changes no verdict', () => {
  /** The visible rule for `f_b` reads `f_a`, which this overlay withholds. */
  const hideByWithheldRead = visibleRule('f_b', {
    kind: 'compare',
    op: '==',
    args: [
      { kind: 'path', path: 'f_a' },
      { kind: 'literal', domain: 'string', value: 'x' },
    ],
  });

  const GATE: CompiledRule = {
    ruleId: 'r_gate',
    kind: 'gate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'gate.relevance',
    expr: { kind: 'literal', domain: 'boolean', value: true },
    gate: {
      hard: true,
      items: [
        {
          itemId: 'i_relevance',
          messageKey: 'gate.relevance',
          expr: { kind: 'call', op: 'is_relevant', args: [{ kind: 'path', path: 'f_b' }] },
        },
      ],
    },
  } as CompiledRule;

  const withheld: EvaluationInput = {
    values: { f_a: 'y', f_b: 'y' },
    access: [{ fieldId: 'f_a', access: 'masked' }],
  };

  it('leaves the gate verdict the same wherever the rule is declared', () => {
    const declaredFirst = evaluateGate(
      { ...SCHEMA, rules: [hideByWithheldRead, GATE] },
      withheld,
      {},
    );
    const declaredLast = evaluateGate(
      { ...SCHEMA, rules: [GATE, hideByWithheldRead] },
      withheld,
      {},
    );
    expect(declaredFirst.hasGate && declaredFirst.outcome).toBe('OPEN');
    expect(declaredLast.hasGate && declaredLast.outcome).toBe(
      declaredFirst.hasGate && declaredFirst.outcome,
    );
    expect(gateItemsOf(declaredLast.report.gates?.['r_gate'])).toEqual(
      gateItemsOf(declaredFirst.report.gates?.['r_gate']),
    );
    // The refusal is still reported, once, as the fact it is.
    for (const report of [declaredFirst.report, declaredLast.report]) {
      expect(report.diagnostics.filter((entry) => entry.code === 'ACCESS_DENIED')).toHaveLength(1);
    }
  });

  it('leaves a screen without the reason the rule it pulled in recorded', () => {
    const SCREEN: CompiledRule = {
      ruleId: 'r_screen',
      kind: 'screen',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'screen.relevance',
      expr: { kind: 'call', op: 'is_relevant', args: [{ kind: 'path', path: 'f_b' }] },
    } as CompiledRule;
    const declaredFirst = evaluate(
      { ...SCHEMA, rules: [hideByWithheldRead, SCREEN] },
      withheld,
      {},
    );
    const declaredLast = evaluate({ ...SCHEMA, rules: [SCREEN, hideByWithheldRead] }, withheld, {});
    expect(declaredLast.screens?.['r_screen']?.reasons).toEqual(
      declaredFirst.screens?.['r_screen']?.reasons,
    );
    expect(declaredLast.screens?.['r_screen']?.reasons).toEqual([]);
    expect(declaredLast.diagnostics).toEqual(declaredFirst.diagnostics);
  });
});

/**
 * A screen that asks `rule_ok` about a rule the artifact has not evaluated pulls that rule's
 * evaluation into its own slice. The causes that rule records — a missing table, a refused
 * read — belong to that rule's result and explain trail, not to the asking screen, so the
 * screen's reasons must be the same whichever side of the screen the rule is declared on.
 */
describe('a rule a screen asks about changes no reason', () => {
  const staleTable: CompiledRule = {
    ruleId: 'r_stale',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_b',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.table',
    expr: {
      kind: 'call',
      op: 'lookup',
      args: [
        { kind: 'path', path: 't_missing' },
        { kind: 'list', items: [{ kind: 'path', path: 'f_b' }] },
      ],
    },
  };

  const asker: CompiledRule = {
    ruleId: 'r_screen',
    kind: 'screen',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'screen.check',
    expr: {
      kind: 'call',
      op: 'rule_ok',
      args: [{ kind: 'literal', domain: 'string', value: 'r_stale' }],
    },
  };

  it('states the same reasons whichever side of the screen the rule is declared', () => {
    const input: EvaluationInput = { values: { f_b: 'x' } };
    const declaredAfter = evaluate({ ...SCHEMA, rules: [asker, staleTable] }, input, {});
    const declaredBefore = evaluate({ ...SCHEMA, rules: [staleTable, asker] }, input, {});
    expect(declaredAfter.screens?.['r_screen']?.reasons).toEqual(
      declaredBefore.screens?.['r_screen']?.reasons,
    );
    expect(declaredAfter.screens?.['r_screen']?.reasons).toEqual([]);
    // The stale table is still one fact of the report, attributed to the rule that read it.
    for (const report of [declaredAfter, declaredBefore]) {
      expect(report.diagnostics.filter((entry) => entry.code === 'STALE_DATA')).toHaveLength(1);
    }
  });
});
