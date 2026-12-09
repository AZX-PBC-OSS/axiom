import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { describeFormState, evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledRule, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { NodeLedger, evaluationBudget } from '../eval/budget.js';

/**
 * The decision ceiling bounds the report a pass may allocate.
 *
 * A decision is one `rules[]` entry: a whole-record rule answers once, an item rule once per
 * row. The recorded measurement is 301 bytes per decision (200,000 decisions canonicalise to
 * 60.2 MB, measured by evaluating `AUDIT_ROWS` × `AUDIT_RULES`), so a million decisions is
 * roughly a third of a gigabyte of report; nothing refused that shape before, and an artifact could
 * exhaust a device's memory after every rule had run. The ceiling is a budget, so a shape below
 * it evaluates and a shape above it refuses with `COST_BUDGET_EXCEEDED` for the `decisions`
 * dimension — it is never a truncated report.
 */

/** The measured legal shape: 100,000 rows and two item rules, 200,000 decisions. */
const AUDIT_ROWS = 100_000;
const AUDIT_RULES = 2;

/** One row over the ceiling, so the refusal happens before a result per row is allocated. */
const OVER_CEILING_ROWS = 500_001;

function itemArtifact(ruleCount: number): CompiledSchema {
  const document = {
    schemaId: 'decision_budget',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_code' },
        fields: [
          { fieldId: 'f_code', primitive: 'string', control: 'text' },
          { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
        ],
      },
    ],
    rules: Array.from({ length: ruleCount }, (_unused, index) => ({
      ruleId: `r_row_${String(index)}`,
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.row',
      expr: '$it.f_amount >= 0',
    })),
    messages: { 'm.row': { en: 'row' } },
  };
  const result = compile(JSON.stringify(document));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.schema;
}

function rows(count: number): readonly Record<string, unknown>[] {
  return Array.from({ length: count }, (_unused, index) => ({
    f_code: `c${String(index)}`,
    f_amount: index % 10,
  }));
}

describe('the decision ceiling', { timeout: 300_000 }, () => {
  it('admits the measured 100,000-row, two-rule audit and reports its decision count', () => {
    const report = evaluate(itemArtifact(AUDIT_RULES), {
      values: { f_rows: rows(AUDIT_ROWS) },
    });
    expect(report.diagnostics).toEqual([]);
    expect(report.rules).toHaveLength(AUDIT_ROWS * AUDIT_RULES);
  });

  it('refuses a shape above the ceiling before allocating a result per row', () => {
    const report = evaluate(itemArtifact(1), {
      values: { f_rows: rows(OVER_CEILING_ROWS) },
    });
    // The refused rule contributes one failed entry; the 500,000 legal rows are not a report.
    expect(report.rules).toHaveLength(1);
    const refusal = report.diagnostics.find(
      (diagnostic) => diagnostic.code === 'COST_BUDGET_EXCEEDED',
    );
    expect(refusal?.params).toEqual({
      limit: 500_000,
      dimension: 'decisions',
      operation: 'item rule',
      detail:
        'the item rule would produce more report decisions than this evaluation allows (limit 500000)',
    });
  });

  it('does not skip a gate whose post-body decision charge fails', () => {
    const base = itemArtifact(5);
    const gate = {
      ruleId: 'r_gate',
      kind: 'gate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'm.gate',
      expr: { kind: 'literal', domain: 'boolean', value: true },
      gate: {
        hard: false,
        onReadOnlyError: 'block',
        items: [
          {
            itemId: 'i_secret',
            messageKey: 'm.secret',
            expr: {
              kind: 'compare',
              op: '==',
              args: [
                { kind: 'path', path: 'f_secret' },
                { kind: 'literal', domain: 'string', value: 'open' },
              ],
            },
          },
        ],
      },
    } satisfies CompiledRule;
    const compiled: CompiledSchema = {
      ...base,
      fields: [...base.fields, { fieldId: 'f_secret', primitive: 'string', control: 'text' }],
      rules: [...(base.rules ?? []), gate],
    };
    const state = describeFormState(compiled, {
      values: { f_rows: rows(AUDIT_ROWS), f_secret: 'open' },
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_secret', access: 'masked' }],
      },
    });
    // Five item rules exhaust the decision allowance exactly. The gate evaluates its refused
    // item, then its own result crosses the ceiling. That whole-rule error must not read as an
    // access-only skip merely because the body also observed a refusal.
    expect(state.report.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'COST_BUDGET_EXCEEDED', ruleId: 'r_gate' }),
    );
    expect(state.undeterminedChecks).toContainEqual({ kind: 'gate', gateId: 'r_gate' });
    expect(state.verdict).toBe('UNDETERMINED');
  });

  it('checks the block before it commits the charge', { timeout: 5_000 }, () => {
    // The ledger's own contract: `ensureDecisionRoom` refuses without spending, and
    // `spendDecisions` records what a rule actually produced. Splitting them is what keeps a
    // hostile row count from allocating the block a report would have carried.
    const budget = evaluationBudget(0, 1);
    const ledger = new NodeLedger(budget);
    expect(() => ledger.ensureDecisionRoom(budget.decisions + 1, 'item rule')).toThrow(
      /report decisions/,
    );
    ledger.ensureDecisionRoom(budget.decisions, 'item rule');
    ledger.spendDecisions(budget.decisions, 'item rule');
    expect(() => ledger.spendDecisions(1, 'item rule')).toThrow(/report decisions/);
  });

  it('admits a duplicate-keyed array when offending rows fit within the decision ceiling', () => {
    // 490,000 ordinary decisions (98,000 rows * 5 item rules) plus 2 duplicate rows inside a
    // 20,000-row array produces 490,002 decisions, well within the 500,000 ceiling.
    // The duplicate array must exceed 10,000 rows to stay discriminating: at 10,000 rows,
    // whole-array charging hits exactly 500,000 and admits; 20,000 rows forces 510,000 > 500,000.
    const twoArraySchema = compile(
      JSON.stringify({
        schemaId: 'decision_budget_duplicate_rows_legal',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_rows',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_code' },
            fields: [
              { fieldId: 'f_code', primitive: 'string', control: 'text' },
              { fieldId: 'f_amount', primitive: 'integer', control: 'integer' },
            ],
          },
          {
            fieldId: 'f_dups',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_dup_code' },
            fields: [
              { fieldId: 'f_dup_code', primitive: 'string', control: 'text' },
              { fieldId: 'f_dup_amount', primitive: 'integer', control: 'integer' },
            ],
          },
        ],
        rules: [
          ...Array.from({ length: 5 }, (_unused, index) => ({
            ruleId: `r_row_${String(index)}`,
            kind: 'validate',
            scope: 'item',
            fieldId: 'f_rows',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm.row',
            expr: '$it.f_amount >= 0',
          })),
          {
            ruleId: 'r_dup',
            kind: 'validate',
            scope: 'item',
            fieldId: 'f_dups',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm.row',
            expr: '$it.f_dup_amount >= 0',
          },
        ],
        messages: { 'm.row': { en: 'row' } },
      }),
    );
    if (!twoArraySchema.ok) throw new Error(JSON.stringify(twoArraySchema.diagnostics));

    const legalDupRows = Array.from({ length: 20_000 }, (_unused, index) => ({
      f_dup_code: index < 2 ? 'dup_pair' : `u${String(index)}`,
      f_dup_amount: 1,
    }));

    const legalReport = evaluate(twoArraySchema.schema, {
      values: { f_rows: rows(98_000), f_dups: legalDupRows },
    });
    expect(
      legalReport.diagnostics.some((diagnostic) => diagnostic.code === 'COST_BUDGET_EXCEEDED'),
    ).toBe(false);
    const dupResults = legalReport.rules.filter((entry) => entry.ruleId === 'r_dup');
    expect(dupResults).toHaveLength(2);
    expect(
      dupResults.every((entry) => entry.status === 'FAIL' && entry.rowKey === 'dup_pair'),
    ).toBe(true);
    expect(legalReport.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'ROW_IDENTITY',
        ruleId: 'r_dup',
        fieldId: 'f_dups',
        rowKey: 'dup_pair',
      }),
    );
  });

  it('refuses an over-ceiling duplicate-keyed array before allocating per-row results or ROW_IDENTITY diagnostics', () => {
    const duplicateSchema = compile(
      JSON.stringify({
        schemaId: 'decision_budget_duplicate_rows_refusal',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [
          {
            fieldId: 'f_dups',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_dup_code' },
            fields: [
              { fieldId: 'f_dup_code', primitive: 'string', control: 'text' },
              { fieldId: 'f_dup_amount', primitive: 'integer', control: 'integer' },
            ],
          },
        ],
        rules: [
          {
            ruleId: 'r_dup',
            kind: 'validate',
            scope: 'item',
            fieldId: 'f_dups',
            severity: 'block',
            evaluateOn: 'client',
            messageKey: 'm.row',
            expr: '$it.f_dup_amount >= 0',
          },
        ],
        messages: { 'm.row': { en: 'row' } },
      }),
    );
    if (!duplicateSchema.ok) throw new Error(JSON.stringify(duplicateSchema.diagnostics));

    // 500,012 rows with 500,002 offending rows across diverging duplicate groups:
    //   - 1 group of 200,000 rows (`dup_large`)
    //   - 1 group of 150,000 rows (`dup_medium`)
    //   - 1 group of 100,000 rows (`dup_small`)
    //   - 25,001 pairs of 2 rows (`dup_pair_0` .. `dup_pair_25000`, 50,002 rows)
    //   - 10 unique rows
    // Because the whole array is also above 500,000 rows, offending-row-sum versus whole-array
    // discrimination is pinned by the legal near-ceiling case above; this case pins pre-allocation
    // refusal (`would produce` detail and zero `ROW_IDENTITY` diagnostics) on the duplicate path.
    const overCeilingDupRows = Array.from({ length: 500_012 }, (_unused, index) => {
      let code: string;
      if (index < 200_000) code = 'dup_large';
      else if (index < 350_000) code = 'dup_medium';
      else if (index < 450_000) code = 'dup_small';
      else if (index < 500_002) code = `dup_pair_${String(Math.floor((index - 450_000) / 2))}`;
      else code = `u${String(index)}`;
      return { f_dup_code: code, f_dup_amount: 1 };
    });

    const refusedReport = evaluate(duplicateSchema.schema, {
      values: { f_dups: overCeilingDupRows },
    });
    const refusal = refusedReport.diagnostics.find(
      (diagnostic) => diagnostic.code === 'COST_BUDGET_EXCEEDED' && diagnostic.ruleId === 'r_dup',
    );
    expect(refusal?.params).toEqual({
      limit: 500_000,
      dimension: 'decisions',
      operation: 'item rule',
      detail:
        'the item rule would produce more report decisions than this evaluation allows (limit 500000)',
    });
    expect(
      refusedReport.diagnostics.some(
        (diagnostic) => diagnostic.code === 'ROW_IDENTITY' && diagnostic.ruleId === 'r_dup',
      ),
    ).toBe(false);
    const dupRuleResults = refusedReport.rules.filter((entry) => entry.ruleId === 'r_dup');
    expect(dupRuleResults).toHaveLength(1);
    expect(dupRuleResults[0]?.status).toBe('UNKNOWN');
  });
});
