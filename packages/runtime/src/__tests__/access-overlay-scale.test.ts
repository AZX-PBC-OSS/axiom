import { describe, expect, it } from 'vitest';
import { createAccessWindow, evaluate, fieldKey } from '@azx-pbc/axiom-runtime';
import type {
  AccessOverlay,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  ExprNode,
} from '@azx-pbc/axiom-runtime';
import { overlayRowRuleComparisons } from '@azx-pbc/axiom-runtime/testing';

/**
 * An overlay that grants access row by row is one `exact` rule per row.
 *
 * The resolver must meet each of those rules once: the exact level's field-wide answer is the
 * same for every row, so intersecting it with every rule for the same row, once per rule, was
 * the rows times the rows. The count below is the visited row rules — a property of the rule
 * set — rather than a stopwatch, so a return to the pairwise form fails by a number.
 */

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const compare = (left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op: '>=',
  args: [left, right],
});
function message(source: string) {
  return { source, nodes: [{ kind: 'content' as const, value: source }], locale: 'en' as const };
}

function arrayForm(rows: number): { compiled: CompiledSchema; input: EvaluationInput } {
  const fields: readonly CompiledField[] = [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_key' },
      fields: [
        { fieldId: 'f_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      ],
    },
  ];
  const rules: readonly CompiledRule[] = [
    {
      ruleId: 'r_total',
      kind: 'validate',
      scope: 'array',
      fieldId: 'f_rows',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'm.total',
      expr: {
        kind: 'compare',
        op: '>=',
        args: [
          {
            kind: 'call',
            op: 'count_where',
            args: [
              {
                kind: 'comprehension',
                binder: { name: 'r' },
                source: path('f_rows'),
                predicate: compare(path('r.f_qty'), integer(0)),
              },
            ],
          },
          integer(1),
        ],
      },
    },
  ];
  return {
    compiled: {
      schemaId: 'overlay_scale',
      schemaVersion: 1,
      exprVersion: 1,
      fields,
      rules,
      messages: { 'm.total': { en: message('total') } },
    },
    input: {
      values: {
        f_rows: Array.from({ length: rows }, (_unused, index) => ({
          f_key: `key_${String(index)}`,
          f_qty: index,
        })),
      },
    },
  };
}

/** One exact rule per row, beside the field-wide answer the rows narrow. */
function rowOverlay(rows: number): AccessOverlay {
  return {
    accessVersion: 1,
    defaultAccess: 'hidden',
    rules: [
      { kind: 'exact', match: 'f_rows', access: 'read_write' },
      ...Array.from({ length: rows }, (_unused, index) => ({
        kind: 'exact' as const,
        match: `f_rows@string:key_${String(index)}`,
        access: 'read_only' as const,
      })),
    ],
  };
}

describe('a per-row overlay resolves in one pass over its rules', () => {
  it('visits each exact row rule once, however many rows the array holds', () => {
    const small = arrayForm(100);
    const large = arrayForm(400);
    const smallBefore = overlayRowRuleComparisons();
    createAccessWindow(
      small.compiled.fields,
      { values: small.input.values, overlay: rowOverlay(100) },
      {},
    );
    const smallVisits = overlayRowRuleComparisons() - smallBefore;
    const largeBefore = overlayRowRuleComparisons();
    createAccessWindow(
      large.compiled.fields,
      { values: large.input.values, overlay: rowOverlay(400) },
      {},
    );
    const largeVisits = overlayRowRuleComparisons() - largeBefore;

    // One visit per declared row rule: four times the rules is four times the visits, not
    // sixteen. The pairwise form visited the rules times the rules.
    expect(smallVisits).toBe(100);
    expect(largeVisits).toBe(400);
  });

  it('states the same field-wide, per-row and fallback answers a single pass implies', () => {
    const { compiled, input } = arrayForm(3);
    const overlay = rowOverlay(3);
    const window = createAccessWindow(compiled.fields, { values: input.values, overlay }, {});

    // The field-wide `read_write` rule governs the container itself.
    expect(window.accessFor({ fieldId: 'f_rows' })).toBe('read_write');
    // Each row's own rule narrows it to `read_only`.
    for (const rowKey of ['key_0', 'key_1', 'key_2'] as const) {
      expect(window.accessFor({ fieldId: 'f_rows', rowKey })).toBe('read_only');
    }
    // A row no rule names falls back to the field-wide answer, never to the default.
    expect(window.accessFor({ fieldId: 'f_rows', rowKey: 'key_unlisted' })).toBe('read_write');
    // A field no rule names takes the fail-closed default.
    expect(window.accessFor({ fieldId: 'f_qty' })).toBe('hidden');
  });

  it('meets two rules for one row with the field-wide answer in either declaration order', () => {
    const { compiled, input } = arrayForm(1);
    const orders: readonly AccessOverlay['rules'][] = [
      [
        { kind: 'exact', match: 'f_rows', access: 'masked' },
        { kind: 'exact', match: 'f_rows@string:key_0', access: 'read_write' },
        { kind: 'exact', match: 'f_rows@string:key_0', access: 'read_only' },
      ],
      [
        { kind: 'exact', match: 'f_rows@string:key_0', access: 'read_only' },
        { kind: 'exact', match: 'f_rows@string:key_0', access: 'read_write' },
        { kind: 'exact', match: 'f_rows', access: 'masked' },
      ],
    ];
    for (const rules of orders) {
      const window = createAccessWindow(
        compiled.fields,
        { values: input.values, overlay: { accessVersion: 1, defaultAccess: 'hidden', rules } },
        {},
      );
      // `masked` meets `read_write` and `read_only` to `masked`: a row rule narrows the
      // field's own answer and never widens it, whatever order the host declared them in.
      expect(window.accessFor({ fieldId: 'f_rows', rowKey: 'key_0' })).toBe('masked');
      expect(fieldKey({ fieldId: 'f_rows', rowKey: 'key_0' })).toBe('f_rows@string:key_0');
    }
  });

  it('evaluates one array rule under a large per-row overlay', () => {
    const { compiled, input } = arrayForm(2_000);
    // The row members the comprehension reads are delivered under a default that grants them;
    // the per-row rules still govern the array itself.
    const overlay: AccessOverlay = { ...rowOverlay(2_000), defaultAccess: 'read_write' };
    const report = evaluate(compiled, { values: input.values, overlay }, {});
    expect(report.rules.map((result) => result.status)).toEqual(['PASS']);
  });
});
