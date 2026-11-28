import { describe, expect, it } from 'vitest';
import { compile } from '@azx-pbc/axiom-compiler';

/**
 * The step folds name a step the layout declares, checked where the author wrote the call.
 *
 * `rule_ok_in`, `no_blocking_in` and `required_in` take a literal step id
 * (`RULES-1.1.12`). The engine refuses an id the artifact does not declare with
 * `ENGINE_ERROR`, which turns the gate item `UNKNOWN`; catching it at compile time turns a
 * runtime surprise into a diagnostic at the item's own expression slot.
 */

const MESSAGES = {
  'layout.step': { en: 'Details' },
  'gate.close': { en: 'The gate is closed.' },
  'gate.item': { en: 'This check failed.' },
} as const;

const FIELDS = [{ fieldId: 'f_name', primitive: 'string', control: 'text' }] as const;

function item(itemId: string, expr: string): Record<string, unknown> {
  return { itemId, expr, messageKey: 'gate.item' };
}

function document(items: readonly Record<string, unknown>[]): Record<string, unknown> {
  return {
    schemaId: 'step_references',
    schemaVersion: 1,
    exprVersion: 1,
    primaryGateId: 'r_gate',
    fields: FIELDS,
    messages: MESSAGES,
    layout: [
      {
        kind: 'wizard',
        children: [
          {
            kind: 'step',
            stepId: 's_details',
            titleKey: 'layout.step',
            children: [{ kind: 'field', fieldId: 'f_name' }],
          },
        ],
      },
    ],
    rules: [
      {
        ruleId: 'r_gate',
        kind: 'gate',
        scope: 'record',
        evaluateOn: 'client',
        severity: 'block',
        messageKey: 'gate.close',
        expr: 'true',
        gate: { hard: true, items },
      },
    ],
  };
}

describe('the step folds against the declared layout', () => {
  it.each(['rule_ok_in', 'no_blocking_in', 'required_in'])(
    'refuses %s naming a step no layout node declares',
    (op) => {
      const result = compile(JSON.stringify(document([item('g_step', `${op}("s_missing")`)])));
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.diagnostics).toContainEqual(
        expect.objectContaining({
          code: 'UNKNOWN_IDENTIFIER',
          path: '$.rules[0].gate.items[0].expr',
          detail: `\`${op}\` names \`s_missing\`, which this layout does not declare; name a declared \`stepId\` or layout \`sectionId\`, or add the step the fold should read`,
        }),
      );
    },
  );

  it('refuses every undeclared step in one compile, each at its own item expression', () => {
    const result = compile(
      JSON.stringify(
        document([
          item('g_ok', 'rule_ok_in("s_missing")'),
          item('g_nb', 'no_blocking_in("s_missing")'),
          item('g_req', 'required_in("s_missing")'),
        ]),
      ),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(
      result.diagnostics
        .filter((diagnostic) => diagnostic.code === 'UNKNOWN_IDENTIFIER')
        .map((diagnostic) => [diagnostic.path, diagnostic.detail]),
    ).toEqual([
      [
        '$.rules[0].gate.items[0].expr',
        '`rule_ok_in` names `s_missing`, which this layout does not declare; name a declared `stepId` or layout `sectionId`, or add the step the fold should read',
      ],
      [
        '$.rules[0].gate.items[1].expr',
        '`no_blocking_in` names `s_missing`, which this layout does not declare; name a declared `stepId` or layout `sectionId`, or add the step the fold should read',
      ],
      [
        '$.rules[0].gate.items[2].expr',
        '`required_in` names `s_missing`, which this layout does not declare; name a declared `stepId` or layout `sectionId`, or add the step the fold should read',
      ],
    ]);
  });

  it.each(['rule_ok_in', 'no_blocking_in', 'required_in'])(
    'admits %s naming a declared step',
    (op) => {
      const result = compile(JSON.stringify(document([item('g_step', `${op}("s_details")`)])));
      expect(result.ok).toBe(true);
    },
  );

  it('admits a declared section anchor, which is a fold target too', () => {
    // The engine folds a section's fields as well as a step's (`eval/rule/steps.ts`), so the
    // compile check must not refuse a target the artifact evaluates.
    const result = compile(
      JSON.stringify({
        ...document([item('g_section', 'rule_ok_in("s_review")')]),
        fields: [
          {
            fieldId: 'f_name',
            primitive: 'string',
            control: 'text',
            annotations: { sectionId: 's_review' },
          },
        ],
        layout: [
          {
            kind: 'section',
            sectionId: 's_review',
            titleKey: 'layout.step',
            children: [{ kind: 'field', fieldId: 'f_name' }],
          },
        ],
      }),
    );
    expect(result.ok).toBe(true);
  });
});
