import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, EvaluationInput, Outcome } from '@azx-pbc/axiom-runtime';

/**
 * Data visibility through one rule naming several fields, `spec/semantics/rules-v1.md`
 * a `visible` rule's targets are the fields it hides, and `is_relevant`
 * answers from the same rules. Every document here goes through `compile`,
 * so each case also proves the contract admits the rule the runtime then consumes.
 *
 * A rule that hides a container hides what the container declares; that half is observable
 * through the submission projection, which asks visibility per declaration, and is pinned in
 * `submission-projection.test.ts`.
 */

const FIELDS: readonly unknown[] = [
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_a', primitive: 'string', control: 'text' },
  { fieldId: 'f_b', primitive: 'string', control: 'text' },
  { fieldId: 'f_c', primitive: 'string', control: 'text' },
  {
    fieldId: 'f_record',
    primitive: 'record',
    fields: [
      { fieldId: 'f_street', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_nested',
        primitive: 'record',
        fields: [{ fieldId: 'f_deep', primitive: 'string', control: 'text' }],
      },
    ],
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
];

const MESSAGES = {
  'validate.relevance': { en: 'relevance' },
  'validate.reads_hidden': { en: 'reads hidden' },
};

/** The check asks the relevance question, so the answer reaches the report as an outcome. */
function relevanceCheck(path: string): unknown {
  return {
    ruleId: 'r_relevance_check',
    kind: 'validate',
    scope: 'field',
    severity: 'block',
    evaluateOn: 'client',
    fieldId: 'f_a',
    messageKey: 'validate.relevance',
    expr: `is_relevant(${path})`,
  };
}

function visible(expr: string, targets: readonly string[] | string): unknown {
  return Array.isArray(targets)
    ? {
        ruleId: 'r_visible',
        kind: 'visible',
        scope: 'record',
        evaluateOn: 'client',
        fieldIds: targets,
        expr,
      }
    : {
        ruleId: 'r_visible',
        kind: 'visible',
        scope: 'field',
        evaluateOn: 'client',
        fieldId: targets,
        expr,
      };
}

function compiled(rules: readonly unknown[]): CompiledSchema {
  const result = compile(
    JSON.stringify({
      schemaId: 'visibility_targets',
      schemaVersion: 1,
      exprVersion: 1,
      fields: FIELDS,
      messages: MESSAGES,
      rules,
    }),
  );
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics, null, 2));
  return result.schema;
}

/** The relevance check's outcome for one path: `PASS` means the field is relevant (visible). */
function relevance(
  rules: readonly unknown[],
  path: string,
  input: EvaluationInput = { values: {} },
): Outcome {
  const schema = compiled([relevanceCheck(path), ...rules]);
  const report = evaluate(schema, input, {});
  const result = report.rules.find((entry) => entry.ruleId === 'r_relevance_check');
  if (result === undefined) throw new Error('the relevance check rule produced no result');
  return result.status;
}

describe('a visible rule naming several fields', () => {
  it.each(['f_a', 'f_b'])('hides %s when it fails', (path) => {
    expect(relevance([visible('false', ['f_a', 'f_b'])], path)).toBe('FAIL');
  });

  it('leaves a field it does not name visible', () => {
    expect(relevance([visible('false', ['f_a', 'f_b'])], 'f_c')).toBe('PASS');
  });

  it('decides every target once the expression holds', () => {
    expect(relevance([visible('true', ['f_a', 'f_b'])], 'f_b')).toBe('PASS');
  });

  it('keeps a field the rule cannot decide visible', () => {
    // hiding is never used to make an undetermined value disappear.
    expect(relevance([visible('f_flag', ['f_a', 'f_b'])], 'f_b')).toBe('PASS');
  });

  it('answers the same wherever the rule is declared', () => {
    const statusOf = (rules: readonly unknown[]): Outcome | undefined =>
      evaluate(compiled(rules), { values: {} }, {}).rules.find(
        (entry) => entry.ruleId === 'r_relevance_check',
      )?.status;
    expect(statusOf([visible('false', ['f_a', 'f_b']), relevanceCheck('f_b')])).toBe('FAIL');
    expect(statusOf([relevanceCheck('f_b'), visible('false', ['f_a', 'f_b'])])).toBe('FAIL');
  });
});

describe('a visible rule naming a container', () => {
  it.each(['f_record.f_street', 'f_record.f_nested.f_deep'])(
    'hides the member reached through it at %s',
    (path) => {
      expect(relevance([visible('false', ['f_record'])], path)).toBe('FAIL');
    },
  );

  it('hides what a container named in a target list declares', () => {
    // a rule naming several fields declares `fieldIds`, and a container in
    // that list decides everything it declares — the only spelling in which
    // a container and a leaf share one rule.
    const rules = [visible('false', ['f_record', 'f_c'])];
    expect(relevance(rules, 'f_record.f_nested.f_deep')).toBe('FAIL');
    expect(relevance(rules, 'f_c')).toBe('FAIL');
    expect(relevance(rules, 'f_a')).toBe('PASS');
  });

  it('hides one container without hiding its siblings', () => {
    expect(relevance([visible('false', ['f_record'])], 'f_a')).toBe('PASS');
  });

  it('answers false for $it and $it.member in an item rule when the array or member is hidden', () => {
    // cascades hiding into an array's items and makes
    // `is_relevant` answer from those same rules. Because hiding never prevents reading
    // item rules and comprehensions still receive the row elements, so a
    // binder path must resolve its declaration rather than assuming delivery implies relevance.
    const itemCheck = (expr: string) => ({
      ruleId: 'r_item_relevance',
      kind: 'validate',
      scope: 'item',
      severity: 'block',
      evaluateOn: 'client',
      fieldId: 'f_lines',
      messageKey: 'validate.relevance',
      expr,
    });
    const input: EvaluationInput = {
      values: { f_lines: [{ f_row: 'r_1', f_line_note: 'captured' }] },
    };
    const byArray = evaluate(
      compiled([visible('false', ['f_lines']), itemCheck('is_relevant($it.f_line_note)')]),
      input,
      {},
    );
    expect(byArray.rules.find((entry) => entry.ruleId === 'r_item_relevance')?.status).toBe('FAIL');

    const byRow = evaluate(
      compiled([visible('false', ['f_lines']), itemCheck('is_relevant($it)')]),
      input,
      {},
    );
    expect(byRow.rules.find((entry) => entry.ruleId === 'r_item_relevance')?.status).toBe('FAIL');

    const byMember = evaluate(
      compiled([visible('false', 'f_line_note'), itemCheck('is_relevant($it.f_line_note)')]),
      input,
      {},
    );
    expect(byMember.rules.find((entry) => entry.ruleId === 'r_item_relevance')?.status).toBe(
      'FAIL',
    );

    const visibleCase = evaluate(
      compiled([visible('true', ['f_lines']), itemCheck('is_relevant($it.f_line_note)')]),
      input,
      {},
    );
    expect(visibleCase.rules.find((entry) => entry.ruleId === 'r_item_relevance')?.status).toBe(
      'PASS',
    );
  });

  it('answers false inside a comprehension when the iterated array or member is hidden', () => {
    const comprehensionCheck = {
      ruleId: 'r_comp_relevance',
      kind: 'validate',
      scope: 'record',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.relevance',
      expr: 'all(x in f_lines: is_relevant(x.f_line_note))',
    };
    const input: EvaluationInput = {
      values: { f_lines: [{ f_row: 'r_1', f_line_note: 'captured' }] },
    };
    const report = evaluate(
      compiled([visible('false', ['f_lines']), comprehensionCheck]),
      input,
      {},
    );
    expect(report.rules.find((entry) => entry.ruleId === 'r_comp_relevance')?.status).toBe('FAIL');
  });
});

describe('a single-target visible rule', () => {
  it('still hides the field it names', () => {
    expect(relevance([visible('false', 'f_b')], 'f_b')).toBe('FAIL');
  });

  it('reports the same answer as the one-entry list', () => {
    expect(relevance([visible('false', 'f_b')], 'f_b')).toBe(
      relevance([visible('false', ['f_b'])], 'f_b'),
    );
  });
});

describe('hiding never destroys a captured value', () => {
  it('lets another rule read the field a visible rule hides', () => {
    // hiding is a presentation decision, so the value stays readable and
    // the evaluation does not mutate the caller's record.
    const rules = [
      visible('false', ['f_b']),
      {
        ruleId: 'r_reads_hidden',
        kind: 'validate',
        scope: 'record',
        severity: 'block',
        evaluateOn: 'client',
        messageKey: 'validate.reads_hidden',
        expr: 'f_b == "kept"',
      },
    ];
    const input: EvaluationInput = { values: { f_b: 'kept' } };
    const report = evaluate(compiled(rules), input, {});
    expect(report.rules.find((entry) => entry.ruleId === 'r_reads_hidden')?.status).toBe('PASS');
    expect(input.values).toEqual({ f_b: 'kept' });
  });
});
