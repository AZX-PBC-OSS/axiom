import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';
import { evaluate, exportSubmission } from '@azx-pbc/axiom-runtime';

/**
 * An `item`-scoped `visible` rule, `spec/semantics/rules-v1.md`,
 * `spec/semantics/canonical-v1.md`.
 *
 * makes an item rule's `fieldId` the array it addresses, so the array is the
 * target such a rule names; evaluates it once per row; and
 * hides every target a `FAIL` names together with everything that target declares. The
 * metaschema admits the document and the report states the `FAIL`, so the one answer the
 * contract forbids is the one this suite finds today: the rule compiles, reports `FAIL`, hides
 * nothing, and an `onHide: "exclude"` document exports the values the author's rule names.
 *
 * The assertion deliberately does not choose between the repairs — refusing the document at
 * compile, folding the row outcomes into one declaration-level answer, or hiding per row are
 * all open to the owner. It pins only what no reading allows: a rule the report calls `FAIL`
 * MUST NOT leave its target in the projection.
 */

const FIELDS: readonly unknown[] = [
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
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

const DOCUMENT = {
  schemaId: 'item_visibility_rules',
  schemaVersion: 1,
  exprVersion: 1,
  onHide: 'exclude',
  fields: FIELDS,
  rules: [
    {
      ruleId: 'r_row_visible',
      kind: 'visible',
      scope: 'item',
      evaluateOn: 'client',
      fieldId: 'f_lines',
      expr: 'false',
    },
  ],
};

/** `f_flag` is false, so the rule's constant expression decides `FAIL` for the one row. */
const INPUT = { values: { f_flag: false, f_lines: [{ f_row: 'r_1', f_line_note: 'one' }] } };

describe('an item-scoped visible rule', () => {
  it('never leaves the values it decides `FAIL` in an excluding projection', () => {
    const result = compile(JSON.stringify(DOCUMENT));
    if (!result.ok) {
      // Refused at compile: the construct fails loudly, which is all the contract needs of a
      // rule the runtime has no declaration-level answer for.
      expect(result.diagnostics).toMatchObject([
        { code: 'INVALID_RULE_SCOPE', path: '$.rules[0].scope' },
      ]);
      return;
    }
    const report = evaluate(result.schema, INPUT, {});
    expect(report.rules.map((entry) => entry.status)).toEqual(['FAIL']);
    expect(exportSubmission(result.schema, INPUT)).toEqual({ f_flag: false });
  });
});
