import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { canonicalizeRestricted, evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationReport } from '@azx-pbc/axiom-runtime';

/**
 * The report is a statement about the record, not about the author's line order.
 *
 * This is the direct check beside `section-order.test.ts`'s permutation property: one artifact
 * is evaluated twice, the second time with its rule declarations written in the reverse order.
 * A report that kept declaration order would emit the ids in the declared and reversed orders
 * and move `reportHash`; one that kept production order would also swap the two deferred
 * diagnostics, since both rules are server-evaluated. Both are asserted against the canonical
 * order stated here, so an implementation that happens to match by coincidence is not enough.
 */

const FIELDS: readonly Record<string, unknown>[] = [
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_amount', primitive: 'decimal', control: 'decimal' },
];

const MESSAGES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'validate.alpha': { en: 'The flag is not set.' },
  'validate.delta': { en: 'The delta check runs on the server.' },
  'validate.echo': { en: 'The echo check runs on the server.' },
  'validate.middle': { en: 'The amount is not above ten.' },
  'validate.zulu': { en: 'The amount is not positive.' },
};

const RULES: readonly Readonly<Record<string, unknown>>[] = [
  {
    ruleId: 'r_middle',
    kind: 'validate',
    scope: 'record',
    severity: 'warn',
    evaluateOn: 'client',
    messageKey: 'validate.middle',
    expr: 'f_amount > 10',
  },
  {
    ruleId: 'r_alpha',
    kind: 'validate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.alpha',
    expr: 'f_flag',
  },
  {
    ruleId: 'r_zulu',
    kind: 'validate',
    scope: 'field',
    fieldId: 'f_amount',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.zulu',
    expr: 'f_amount > 0',
  },
  // Two server-evaluated rules: each raises `DEFERRED_SERVER_CHECK` while it runs, so their
  // declaration order is the diagnostics' insertion order unless the report canonicalises it.
  {
    ruleId: 'r_echo',
    kind: 'validate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'server',
    messageKey: 'validate.echo',
    expr: 'f_flag',
  },
  {
    ruleId: 'r_delta',
    kind: 'validate',
    scope: 'record',
    severity: 'block',
    evaluateOn: 'server',
    messageKey: 'validate.delta',
    expr: 'f_amount > 0',
  },
];

/** The report's rule results in `ruleId` order, the one canonical report order. */
const CANONICAL_IDS: readonly string[] = ['r_alpha', 'r_delta', 'r_echo', 'r_middle', 'r_zulu'];

/** Both diagnostics share one code, so `ruleId` ranks `r_delta` before `r_echo`. */
const CANONICAL_DIAGNOSTIC_RULES: readonly (string | undefined)[] = ['r_delta', 'r_echo'];

function document(rules: readonly Readonly<Record<string, unknown>>[]): string {
  return JSON.stringify({
    schemaId: 'demo_report_rule_order',
    schemaVersion: 1,
    exprVersion: 1,
    fields: FIELDS,
    messages: MESSAGES,
    rules,
  });
}

function compiledOrThrow(rules: readonly Readonly<Record<string, unknown>>[]): CompiledSchema {
  const result = compile(document(rules));
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

function evaluated(rules: readonly Readonly<Record<string, unknown>>[]): EvaluationReport {
  return evaluate(compiledOrThrow(rules), { values: { f_flag: true, f_amount: '12' } }, {});
}

function ruleIds(report: EvaluationReport): readonly string[] {
  return report.rules.map((result) => result.ruleId);
}

function diagnosticRules(report: EvaluationReport): readonly (string | undefined)[] {
  return report.diagnostics.map((diagnostic) => diagnostic.ruleId);
}

describe('the order a report emits its collections in', () => {
  const declared = evaluated(RULES);
  const reversed = evaluated([...RULES].reverse());

  it('lists rule results in the canonical id order, not the declaration order', () => {
    expect(ruleIds(declared)).toEqual(CANONICAL_IDS);
    expect(ruleIds(reversed)).toEqual(CANONICAL_IDS);
    // Both declaration orders differ from the canonical one, so an implementation that emitted
    // declaration order would fail the assertions above rather than match by coincidence.
    expect(RULES.map((rule) => rule['ruleId'])).not.toEqual(CANONICAL_IDS);
    expect([...RULES].reverse().map((rule) => rule['ruleId'])).not.toEqual(CANONICAL_IDS);
  });

  it('lists diagnostics in canonical order, not the order production raised them', () => {
    expect(diagnosticRules(declared)).toEqual(CANONICAL_DIAGNOSTIC_RULES);
    expect(diagnosticRules(reversed)).toEqual(CANONICAL_DIAGNOSTIC_RULES);
    // The server rules' declaration order is what production-order insertion would emit, and it
    // is the reverse of the canonical order, so the assertion above has a different answer under
    // the regression.
    expect(
      RULES.filter((rule) => rule['evaluateOn'] === 'server').map((rule) => rule['ruleId']),
    ).not.toEqual(CANONICAL_DIAGNOSTIC_RULES);
  });

  it('ranks a diagnostic by the tuple, not by its canonical text or its rule id alone', () => {
    // The diagnostic's identity keys come first in this order:
    //
    // - `DEFERRED_SERVER_CHECK` from `r_a_record` (record scope, no `fieldId`) and from
    //   `r_z_field` (field scope, `fieldId: f_amount`). Their canonical texts differ right after
    //   `"code"`: `"fieldId"` sorts before `"messageKey"`, so text-only order puts `r_z_field`
    //   first even though its `ruleId` is later.
    // - `REQUIRED_UNKNOWN` from `r_aaa_required`, whose `ruleId` sorts before both. A
    //   `ruleId`-only order would put it first; the code is the tuple's first member.
    const rules: readonly Readonly<Record<string, unknown>>[] = [
      {
        ruleId: 'r_aaa_required',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_absent',
        severity: 'warn',
        evaluateOn: 'client',
        // `f_flag` is not in the record, so this required rule is undecided and records
        // `REQUIRED_UNKNOWN`; the rule's `fieldId` is a different declaration.
        expr: 'f_flag',
      },
      {
        ruleId: 'r_a_record',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'server',
        messageKey: 'validate.echo',
        expr: 'f_flag',
      },
      {
        ruleId: 'r_z_field',
        kind: 'validate',
        scope: 'field',
        fieldId: 'f_amount',
        severity: 'block',
        evaluateOn: 'server',
        messageKey: 'validate.echo',
        expr: 'f_amount > 0',
      },
    ];
    const result = compile(
      JSON.stringify({
        schemaId: 'demo_diagnostic_order',
        schemaVersion: 1,
        exprVersion: 1,
        fields: [...FIELDS, { fieldId: 'f_absent', primitive: 'string', control: 'text' }],
        messages: MESSAGES,
        rules,
      }),
    );
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
    const input = { values: { f_amount: '12' } };

    // The literal order: code first, then `ruleId`, then `fieldId`. The final assertion is the
    // full sequence, so a text-only or `ruleId`-only key fails instead of matching by accident.
    const report = evaluate(result.schema, input, {});
    expect(report.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      'DEFERRED_SERVER_CHECK',
      'DEFERRED_SERVER_CHECK',
      'REQUIRED_UNKNOWN',
    ]);
    expect(report.diagnostics.map((diagnostic) => diagnostic.ruleId)).toEqual([
      'r_a_record',
      'r_z_field',
      'r_aaa_required',
    ]);
  });

  it('moves neither hash when the declarations are reversed', () => {
    expect(reversed.behaviorHash).toBe(declared.behaviorHash);
    expect(reversed.reportHash).toBe(declared.reportHash);
    // Beyond the hash: the emitted results are byte-identical, so no section silently reorders.
    expect(canonicalizeRestricted(reversed.rules)).toBe(canonicalizeRestricted(declared.rules));
    expect(canonicalizeRestricted(reversed.diagnostics)).toBe(
      canonicalizeRestricted(declared.diagnostics),
    );
  });
});
