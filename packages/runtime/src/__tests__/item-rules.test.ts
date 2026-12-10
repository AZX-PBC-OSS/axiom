import { readFileSync } from 'node:fs';
import nodePath from 'node:path';
import { Validator } from '@cfworker/json-schema';
import type { Schema } from '@cfworker/json-schema';
import { describe, expect, it } from 'vitest';
import {
  describeFormState,
  evaluate,
  exportSubmission,
  gateItemsOf,
  parseRestrictedJson,
} from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledRule, CompiledSchema, ExprNode } from '@azx-pbc/axiom-runtime';

/**
 * Row-scoped rule evaluation, `spec/semantics/rules-v1.md` with
 * `spec/semantics/identity-v1.md` section 4: an `array`-scoped rule is about the container as
 * a whole, and an `item`-scoped rule answers once per row, keyed by the row's natural key
 * rather than by its position.
 */

const repoRoot = nodePath.resolve(import.meta.dirname, '../../../..');

const STRING_KEYED: readonly CompiledField[] = [
  { fieldId: 'f_header', primitive: 'string', control: 'text' },
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row_key' },
    fields: [
      { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_note', primitive: 'string', control: 'text' },
    ],
  },
];

const INTEGER_KEYED: readonly CompiledField[] = [
  {
    fieldId: 'f_rows',
    primitive: 'array',
    rowKey: { mode: 'natural', fieldId: 'f_row_key' },
    fields: [
      { fieldId: 'f_row_key', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
    ],
  },
];

function schema(fields: readonly CompiledField[], rules: readonly CompiledRule[]): CompiledSchema {
  return { schemaId: 'test_items', schemaVersion: 1, exprVersion: 1, fields, rules };
}

function itemRule(expr: ExprNode, evaluateOn: 'client' | 'server' = 'client'): CompiledRule {
  return {
    ruleId: 'r_row',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_rows',
    severity: 'block',
    evaluateOn,
    messageKey: 'validate.row',
    expr,
  };
}

const fieldPath = (value: string): ExprNode => ({ kind: 'path', path: value });
const int = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const compare = (op: '>' | '>=' | '==', left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op,
  args: [left, right],
});

const qtyPositive = compare('>', fieldPath('$it.f_qty'), int(0));

describe('item-scoped rules', () => {
  it('answers once per row and keys each result by its natural rowKey', () => {
    const report = evaluate(
      schema(STRING_KEYED, [itemRule(qtyPositive)]),
      {
        values: {
          f_rows: [
            { f_row_key: 'r_1', f_qty: 2 },
            { f_row_key: 'r_2', f_qty: 0 },
          ],
        },
      },
      {},
    );
    expect(report.rules.map((result) => [result.rowKey, result.status])).toEqual([
      ['r_1', 'PASS'],
      ['r_2', 'FAIL'],
    ]);
    expect(report.status).toBe('FAIL');
    expect(report.rules[1]?.fields).toContainEqual({ fieldId: 'f_qty', rowKey: 'r_2' });
  });

  it('keeps an integer natural key an integer on the wire', () => {
    const report = evaluate(
      schema(INTEGER_KEYED, [itemRule(qtyPositive)]),
      {
        values: {
          f_rows: [
            { f_row_key: 7, f_qty: 1 },
            { f_row_key: 8, f_qty: 1 },
          ],
        },
      },
      {},
    );
    expect(report.rules.map((result) => result.rowKey)).toEqual([7, 8]);
  });

  it('accepts a natural key whose spelling is not identifier-shaped', () => {
    // A natural key is the record's own data, so `2026-Q1` is a key exactly as `r_1` is.
    // Rejecting it would make a valid schema disable row-scoped validation silently.
    const report = evaluate(
      schema(STRING_KEYED, [itemRule(qtyPositive)]),
      {
        values: {
          f_rows: [
            { f_row_key: '2026-Q1', f_qty: 2 },
            { f_row_key: '0aa1f0c4-7b1e-4a3a-9f6e-2c1d0e5b8a77', f_qty: 0 },
          ],
        },
      },
      {},
    );
    expect(report.rules.map((result) => result.rowKey)).toEqual([
      '2026-Q1',
      '0aa1f0c4-7b1e-4a3a-9f6e-2c1d0e5b8a77',
    ]);
    expect(report.rules[1]?.fields).toContainEqual({
      fieldId: 'f_qty',
      rowKey: '0aa1f0c4-7b1e-4a3a-9f6e-2c1d0e5b8a77',
    });
  });

  it('reports a neighbour boundary as UNKNOWN rather than as a decision', () => {
    // the first row has no predecessor, so the comparison cannot be
    // decided; the second row compares against the first.
    const report = evaluate(
      schema(STRING_KEYED, [
        itemRule(compare('>=', fieldPath('$it.f_qty'), fieldPath('$prev.f_qty'))),
      ]),
      {
        values: {
          f_rows: [
            { f_row_key: 'r_1', f_qty: 1 },
            { f_row_key: 'r_2', f_qty: 2 },
          ],
        },
      },
      {},
    );
    expect(report.rules.map((result) => result.status)).toEqual(['UNKNOWN', 'PASS']);
  });

  it('does not key a neighbour read to the row that made it', () => {
    // `$prev.f_qty` reads the previous row's value, so keying it to the current row would
    // tell a host indexing per-row dependencies that row r_2 read r_2's f_qty — it read
    // r_1's. The neighbour's key is not knowable statically, so the read is unkeyed.
    const report = evaluate(
      schema(STRING_KEYED, [
        itemRule(compare('>=', fieldPath('$it.f_qty'), fieldPath('$prev.f_qty'))),
      ]),
      {
        values: {
          f_rows: [
            { f_row_key: 'r_1', f_qty: 1 },
            { f_row_key: 'r_2', f_qty: 2 },
          ],
        },
      },
      {},
    );
    expect(report.rules[1]?.fields).toEqual([
      { fieldId: 'f_qty', rowKey: 'r_2' },
      { fieldId: 'f_qty' },
      { fieldId: 'f_rows' },
    ]);
  });

  it('reads the row index through $i', () => {
    const report = evaluate(
      schema(STRING_KEYED, [itemRule(compare('==', fieldPath('$i'), int(0)))]),
      {
        values: {
          f_rows: [
            { f_row_key: 'r_1', f_qty: 1 },
            { f_row_key: 'r_2', f_qty: 1 },
          ],
        },
      },
      {},
    );
    expect(report.rules.map((result) => result.status)).toEqual(['PASS', 'FAIL']);
  });

  it('keys a per-row diagnostic by the row it happened in', () => {
    const report = evaluate(
      schema(INTEGER_KEYED, [
        {
          ruleId: 'r_note',
          kind: 'required',
          scope: 'item',
          fieldId: 'f_rows',
          severity: 'block',
          evaluateOn: 'client',
          expr: compare('==', fieldPath('$it.f_qty'), fieldPath('$it.f_qty')),
        },
      ]),
      {
        values: {
          f_rows: [{ f_row_key: 7, f_qty: 1 }, { f_row_key: 8 }],
        },
      },
      {},
    );
    // `$it.f_qty` is absent in the second row, so that row's requirement is unreadable and
    // records which row said so.
    expect(report.diagnostics).toEqual([
      expect.objectContaining({ code: 'REQUIRED_UNKNOWN', rowKey: 8 }),
    ]);
  });

  it('reports a missing list once, undetermined, against the array itself', () => {
    const report = evaluate(schema(STRING_KEYED, [itemRule(qtyPositive)]), { values: {} }, {});
    expect(report.rules).toHaveLength(1);
    expect(report.rules[0]).toMatchObject({ status: 'UNKNOWN' });
    expect(report.rules[0]?.fields).toEqual([{ fieldId: 'f_qty' }, { fieldId: 'f_rows' }]);
    expect(report.rules[0]?.rowKey).toBeUndefined();
  });

  it('withholds every row when one row is restricted', () => {
    // a container read carries every row, so one withheld row refuses the
    // read rather than travelling inside a per-row result.
    const report = evaluate(
      schema(STRING_KEYED, [itemRule(qtyPositive)]),
      {
        values: {
          f_rows: [
            { f_row_key: 'r_1', f_qty: 2 },
            { f_row_key: 'r_2', f_qty: 0 },
          ],
        },
        access: [{ fieldId: 'f_rows', rowKey: 'r_2', access: 'hidden' }],
      },
      {},
    );
    expect(report.rules).toHaveLength(1);
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'ACCESS_DENIED', fieldId: 'f_rows' }),
    );
  });

  it('fails closed when the array declares no natural rowKey', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        fields: [{ fieldId: 'f_qty', primitive: 'integer', control: 'integer' }],
      },
    ];
    const report = evaluate(
      schema(fields, [itemRule(qtyPositive)]),
      { values: { f_rows: [{ f_qty: 1 }] } },
      {},
    );
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics[0]).toMatchObject({
      code: 'ROW_IDENTITY',
      fieldId: 'f_rows',
      params: { reason: 'unkeyed', fieldId: 'f_rows' },
    });
  });

  it('fails closed when a row key is not a canonical scalar', () => {
    // A value outside the declared primitive is a bad *wire value*: the reader refuses it at
    // the array path before any row is named.
    for (const key of [1.5, true]) {
      const report = evaluate(
        schema(STRING_KEYED, [itemRule(qtyPositive)]),
        { values: { f_rows: [{ f_row_key: key, f_qty: 1 }] } },
        {},
      );
      expect(report.rules[0]?.status, JSON.stringify(key)).toBe('UNKNOWN');
      expect(report.diagnostics[0]?.code, JSON.stringify(key)).toBe('ENGINE_ERROR');
    }
    // `null` is a wire value every declaration admits, so the row simply states no key: that is
    // an identity failure the rule can name, not an engine error.
    const report = evaluate(
      schema(STRING_KEYED, [itemRule(qtyPositive)]),
      { values: { f_rows: [{ f_row_key: null, f_qty: 1 }] } },
      {},
    );
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics[0]).toMatchObject({ code: 'ROW_IDENTITY', fieldId: 'f_rows' });
  });

  it('names a duplicate key per row instead of conflating the two rows', () => {
    const report = evaluate(
      schema(STRING_KEYED, [itemRule(qtyPositive)]),
      {
        values: {
          f_rows: [
            { f_row_key: 'r_1', f_qty: 1 },
            { f_row_key: 'r_1', f_qty: 2 },
          ],
        },
      },
      {},
    );
    // Two rows share one key, so neither is matched to the other: each is answered with the
    // key the record states, and the cause names it rather than an undifferentiated error.
    expect(report.rules.map((result) => [result.status, result.rowKey])).toEqual([
      ['FAIL', 'r_1'],
      ['FAIL', 'r_1'],
    ]);
    expect(
      report.diagnostics.filter((diagnostic) => diagnostic.code === 'ROW_IDENTITY'),
    ).toHaveLength(1);
  });

  it('refuses an item-scoped gate that has no per-row report section', () => {
    const report = evaluate(
      schema(STRING_KEYED, [
        {
          ruleId: 'r_gate',
          kind: 'gate',
          scope: 'item',
          fieldId: 'f_rows',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'gate.rows',
          expr: compare('==', int(1), int(1)),
          gate: {
            hard: true,
            items: [{ itemId: 'i_row', expr: qtyPositive, messageKey: 'gate.row' }],
          },
        },
      ]),
      { values: { f_rows: [{ f_row_key: 'r_1', f_qty: 1 }] } },
      {},
    );
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.diagnostics[0]).toMatchObject({ code: 'ENGINE_ERROR' });
  });

  it('defers a server-tier item rule without reading its rows', () => {
    const report = evaluate(
      schema(STRING_KEYED, [itemRule(qtyPositive, 'server')]),
      {
        values: { f_rows: [{ f_row_key: 'r_1', f_qty: 0 }] },
        access: [{ fieldId: 'f_rows', rowKey: 'r_1', access: 'hidden' }],
      },
      {},
    );
    expect(report.rules).toHaveLength(1);
    expect(report.rules[0]).toMatchObject({ status: 'DEFERRED' });
    expect(report.rules[0]?.rowKey).toBeUndefined();
    expect(report.diagnostics).toEqual([
      expect.objectContaining({ code: 'DEFERRED_SERVER_CHECK', ruleId: 'r_row' }),
    ]);
  });
});

describe('array-scoped rules', () => {
  const containerRule: CompiledRule = {
    ruleId: 'r_unique',
    kind: 'validate',
    scope: 'array',
    fieldId: 'f_rows',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'validate.unique',
    expr: {
      kind: 'call',
      op: 'is_unique',
      args: [fieldPath('f_rows'), fieldPath('f_row_key')],
    },
  };

  it('answers once for the whole container', () => {
    const unique = evaluate(
      schema(STRING_KEYED, [containerRule]),
      {
        values: {
          f_rows: [
            { f_row_key: 'r_1', f_qty: 1 },
            { f_row_key: 'r_2', f_qty: 1 },
          ],
        },
      },
      {},
    );
    expect(unique.rules).toHaveLength(1);
    // the list and the key its elements are read for are both reported,
    // even though the key is relative to an element rather than a top-level field.
    expect(unique.rules[0]).toMatchObject({
      status: 'PASS',
      fields: [{ fieldId: 'f_row_key' }, { fieldId: 'f_rows' }],
    });
    expect(unique.rules[0]?.rowKey).toBeUndefined();

    const duplicate = evaluate(
      schema(STRING_KEYED, [containerRule]),
      {
        values: {
          f_rows: [
            { f_row_key: 'r_1', f_qty: 1 },
            { f_row_key: 'r_1', f_qty: 2 },
          ],
        },
      },
      {},
    );
    expect(duplicate.rules[0]?.status).toBe('FAIL');
  });

  it('aggregates across the container through a comprehension', () => {
    const report = evaluate(
      schema(STRING_KEYED, [
        {
          ruleId: 'r_total',
          kind: 'validate',
          scope: 'array',
          fieldId: 'f_rows',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.total',
          expr: compare(
            '>',
            {
              kind: 'call',
              op: 'sum',
              args: [
                {
                  kind: 'comprehension',
                  binder: { name: 'row' },
                  source: fieldPath('f_rows'),
                  valueExpr: fieldPath('$it.f_qty'),
                },
              ],
            },
            int(0),
          ),
        },
      ]),
      {
        values: {
          f_rows: [
            { f_row_key: 'r_1', f_qty: 2 },
            { f_row_key: 'r_2', f_qty: 3 },
          ],
        },
      },
      {},
    );
    expect(report.rules[0]?.status).toBe('PASS');
    // the reads the comprehension made, including the ones through its
    // binder, are reported even though no single row was addressed.
    expect(report.rules[0]?.fields).toEqual([{ fieldId: 'f_qty' }, { fieldId: 'f_rows' }]);
  });
});

describe('the report contract', () => {
  it('accepts an item-scoped result keyed by row', () => {
    const validator = new Validator(
      parseRestrictedJson(
        readFileSync(nodePath.join(repoRoot, 'spec/metaschema/report.v1.json'), 'utf8'),
      ) as Schema,
      '2020-12',
      false,
    );
    for (const [fields, values] of [
      [STRING_KEYED, { f_rows: [{ f_row_key: 'r_1', f_qty: 0 }] }],
      [INTEGER_KEYED, { f_rows: [{ f_row_key: 7, f_qty: 0 }] }],
    ] as const) {
      const report = evaluate(schema(fields, [itemRule(qtyPositive)]), { values }, {});
      const result = validator.validate(report);
      expect(result.valid, JSON.stringify(result.errors)).toBe(true);
    }
  });
});

describe('the fold of an item-scoped rule\u2019s rows', () => {
  /** A gate folding the item rule through both queries, so the fold is read at its consumers. */
  const foldingGate: CompiledRule = {
    ruleId: 'r_fold',
    kind: 'gate',
    scope: 'record',
    evaluateOn: 'client',
    severity: 'block',
    messageKey: 'gate.fold',
    expr: { kind: 'literal', domain: 'boolean', value: true },
    gate: {
      hard: false,
      items: [
        {
          itemId: 'i_rule_ok',
          messageKey: 'gate.fold',
          expr: {
            kind: 'call',
            op: 'rule_ok',
            args: [{ kind: 'literal', domain: 'string', value: 'r_row' }],
          },
        },
        {
          itemId: 'i_no_blocking',
          messageKey: 'gate.fold',
          expr: {
            kind: 'call',
            op: 'no_blocking',
            args: [{ kind: 'literal', domain: 'string', value: 'validate' }],
          },
        },
      ],
    },
  };

  const row = (key: string, qty?: number): Record<string, unknown> => ({
    f_row_key: key,
    ...(qty === undefined ? {} : { f_qty: qty }),
  });

  it.each<{
    readonly name: string;
    readonly values: Readonly<Record<string, unknown>>;
    readonly folded: 'PASS' | 'FAIL' | 'UNKNOWN' | 'DEFERRED';
    readonly rows: readonly string[];
    readonly evaluateOn?: 'client' | 'server';
  }>([
    // The two boundary cases: a present-but-empty list ran no row, and an absent or null list is
    // not an empty one.
    { name: 'a present empty list', values: { f_rows: [] }, folded: 'PASS', rows: [] },
    { name: 'a null list', values: { f_rows: null }, folded: 'UNKNOWN', rows: ['array:UNKNOWN'] },
    { name: 'an absent list', values: {}, folded: 'UNKNOWN', rows: ['array:UNKNOWN'] },
    {
      name: 'one passing row',
      values: { f_rows: [row('a', 1)] },
      folded: 'PASS',
      rows: ['a:PASS'],
    },
    {
      name: 'a deferred rule',
      values: { f_rows: [row('a', 1)] },
      folded: 'DEFERRED',
      rows: ['array:DEFERRED'],
      evaluateOn: 'server',
    },
    {
      name: 'one failing row',
      values: { f_rows: [row('a', 0)] },
      folded: 'FAIL',
      rows: ['a:FAIL'],
    },
    {
      name: 'one undecided row',
      values: { f_rows: [row('a')] },
      folded: 'UNKNOWN',
      rows: ['a:UNKNOWN'],
    },
    {
      name: 'a failure beside a pass',
      values: { f_rows: [row('a', 1), row('b', 0)] },
      folded: 'FAIL',
      rows: ['a:PASS', 'b:FAIL'],
    },
    {
      name: 'an undecided row beside a pass',
      values: { f_rows: [row('a', 1), row('b')] },
      folded: 'UNKNOWN',
      rows: ['a:PASS', 'b:UNKNOWN'],
    },
    {
      name: 'an undecided row beside a failure',
      values: { f_rows: [row('a', 0), row('b')] },
      folded: 'FAIL',
      rows: ['a:FAIL', 'b:UNKNOWN'],
    },
  ])('folds $name to $folded', ({ values, folded, rows, evaluateOn }) => {
    const report = evaluate(
      schema(STRING_KEYED, [itemRule(qtyPositive, evaluateOn), foldingGate]),
      { values },
      {},
    );
    // Every row keeps its own result, and a rule that ran no row reports none.
    expect(
      report.rules
        .filter((result) => result.ruleId === 'r_row')
        .map(
          (result) =>
            `${result.rowKey === undefined ? 'array' : String(result.rowKey)}:${result.status}`,
        ),
    ).toEqual(rows);
    // The rule's single answer is the fold of those results, and `rule_ok` reads it. A
    // `validate` row that fails blocks, so `no_blocking('validate')` answers `false` — `FAIL` —
    // for either undecided fold as well: nothing blocking is not true when nothing was decided.
    const items = gateItemsOf(report.gates?.['r_fold']);
    expect(items.map((item) => item.status)).toEqual([folded, folded === 'PASS' ? 'PASS' : 'FAIL']);
    // The report status folds the same results, read without the gate's own verdict in the way.
    expect(
      evaluate(schema(STRING_KEYED, [itemRule(qtyPositive, evaluateOn)]), { values }, {}).status,
    ).toBe(folded);
  });

  it('does not block on the branch an item-scoped requirement does not take', () => {
    // The item-scope arm of `RULES-1.1.5`: a per-row `required` rule's `FAIL` says the
    // requirement does not apply in that row, which blocks nothing. `no_blocking` folds each
    // row result rather than the rule's single answer, so an undecided row still blocks even
    // where `rule_ok` reads the lattice's `FAIL`.
    const requirement: CompiledRule = {
      ruleId: 'r_required',
      kind: 'required',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_qty',
      severity: 'block',
      evaluateOn: 'client',
      expr: qtyPositive,
    };
    const asking: CompiledRule = {
      ...foldingGate,
      gate: {
        hard: false,
        items: [
          {
            itemId: 'i_rule_ok',
            messageKey: 'gate.fold',
            expr: {
              kind: 'call',
              op: 'rule_ok',
              args: [{ kind: 'literal', domain: 'string', value: requirement.ruleId }],
            },
          },
          {
            itemId: 'i_no_blocking',
            messageKey: 'gate.fold',
            expr: {
              kind: 'call',
              op: 'no_blocking',
              args: [{ kind: 'literal', domain: 'string', value: 'required' }],
            },
          },
        ],
      },
    };
    const statuses = (values: Readonly<Record<string, unknown>>) => {
      const report = evaluate(schema(STRING_KEYED, [requirement, asking]), { values }, {});
      return {
        rule: gateItemsOf(report.gates?.['r_fold']).map((item) => item.status),
        alone: evaluate(schema(STRING_KEYED, [requirement]), { values }, {}).status,
      };
    };

    // Every row takes the branch: the rule reports `FAIL` per row, `rule_ok` reads it, and
    // nothing blocks, so the record passes.
    expect(statuses({ f_rows: [row('a', 0), row('b', 0)] })).toEqual({
      rule: ['FAIL', 'PASS'],
      alone: 'PASS',
    });
    // One row failed and one was undecided: the lattice answers `FAIL`, so `rule_ok` does, but
    // the undecided row blocks — the report and `no_blocking` both say so.
    expect(statuses({ f_rows: [row('a', 0), row('b')] })).toEqual({
      rule: ['FAIL', 'FAIL'],
      alone: 'UNKNOWN',
    });
  });
});

describe('a restricted row member does not decide the whole array', () => {
  /**
   * Access is answered per reference, and an item rule's reference carries the row. One
   * `masked`, `hidden` or stored `write_only` member therefore withholds that member's value —
   * for the rows it withholds — instead of making every row of the array undecidable, and a
   * `write_only` value this session wrote is readable in its own row (`ACCESS-1.3.1`,
   * `ACCESS-1.3.3`).
   */
  const ACCESS_FIELDS: readonly CompiledField[] = [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_secret', primitive: 'string', control: 'text' },
      ],
    },
  ];
  const qtyRule = itemRule(compare('>', fieldPath('$it.f_qty'), int(0)));
  const secretLength: CompiledRule = {
    ...itemRule(
      compare('>', { kind: 'call', op: 'len', args: [fieldPath('$it.f_secret')] }, int(2)),
    ),
    targetFieldId: 'f_secret',
  };
  const values = {
    f_rows: [
      { f_row_key: 'r_1', f_qty: 2, f_secret: 'stored-one' },
      { f_row_key: 'r_2', f_qty: 0, f_secret: 'stored-two' },
    ],
  };
  const overlay = (access: 'masked' | 'hidden' | 'write_only') => ({
    accessVersion: 1,
    defaultAccess: 'read_write' as const,
    rules: [{ kind: 'exact' as const, match: 'f_secret', access }],
  });

  it.each(['masked', 'hidden', 'write_only'] as const)(
    'still decides each row when one member is %s',
    (access) => {
      const report = evaluate(
        schema(ACCESS_FIELDS, [qtyRule]),
        { values, overlay: overlay(access) },
        {},
      );
      // The rule never reads the withheld member, so every row keeps its own answer.
      expect(report.rules.map((result) => [result.rowKey, result.status])).toEqual([
        ['r_1', 'PASS'],
        ['r_2', 'FAIL'],
      ]);
      expect(report.status).toBe('FAIL');
      // The refusal is still a fact the report states, so a gate's read-only policy can see it.
      expect(report.diagnostics).toContainEqual(
        expect.objectContaining({ code: 'ACCESS_DENIED', fieldId: 'f_secret' }),
      );
      // A withheld member never travels: neither stored value appears anywhere in the report.
      expect(JSON.stringify(report)).not.toContain('stored-one');
      expect(JSON.stringify(report)).not.toContain('stored-two');
    },
  );

  it('unlocks a write_only row this session wrote, and only that row', () => {
    const report = evaluate(
      schema(ACCESS_FIELDS, [secretLength]),
      {
        values,
        overlay: overlay('write_only'),
        sessionWrites: [{ fieldId: 'f_secret', rowKey: 'r_1' }],
      },
      {},
    );
    // Row r_1 holds a value this session wrote, so the format check runs there; r_2's stored
    // value is delivered to nobody, so its check is undecided rather than satisfied.
    expect(report.rules.map((result) => [result.rowKey, result.status])).toEqual([
      ['r_1', 'PASS'],
      ['r_2', 'UNKNOWN'],
    ]);
    expect(JSON.stringify(report)).not.toContain('stored-one');
    expect(JSON.stringify(report)).not.toContain('stored-two');
  });

  it('does not unlock every row from a field-wide write_only declaration', () => {
    // The unlock a session owns is keyed by the row it wrote. A reference that names no row is
    // not that row, so it must not deliver the stored values of the rows the session never saw.
    const report = evaluate(
      schema(ACCESS_FIELDS, [secretLength]),
      {
        values,
        overlay: overlay('write_only'),
        sessionWrites: [{ fieldId: 'f_secret' }],
      },
      {},
    );
    expect(report.rules.map((result) => [result.rowKey, result.status])).toEqual([
      ['r_1', 'UNKNOWN'],
      ['r_2', 'UNKNOWN'],
    ]);
    expect(JSON.stringify(report)).not.toContain('stored-one');
    expect(JSON.stringify(report)).not.toContain('stored-two');
  });

  it.each(['masked', 'hidden', 'write_only'] as const)(
    'still decides every row when the %s key may not be stated',
    (access) => {
      // A key this device may not read is a value it may not state, never a row it cannot judge:
      // the record still names the row, so each row decides and the report spells no key
      // (`ACCESS-1.3.4`).
      const report = evaluate(
        schema(ACCESS_FIELDS, [qtyRule]),
        {
          values,
          overlay: {
            accessVersion: 1,
            defaultAccess: 'read_write',
            rules: [{ kind: 'exact', match: 'f_row_key', access }],
          },
        },
        {},
      );
      expect(report.rules.map((result) => result.status)).toEqual(['PASS', 'FAIL']);
      for (const result of report.rules) expect(result.rowKey).toBeUndefined();
      expect(JSON.stringify(report)).not.toContain('r_1');
      expect(JSON.stringify(report)).not.toContain('r_2');
    },
  );

  it('still decides every row when the key is redacted', () => {
    const report = evaluate(
      schema(ACCESS_FIELDS, [qtyRule]),
      { values, redacted: [{ fieldId: 'f_row_key' }] },
      {},
    );
    expect(report.rules.map((result) => result.status)).toEqual(['PASS', 'FAIL']);
    for (const result of report.rules) expect(result.rowKey).toBeUndefined();
    expect(JSON.stringify(report)).not.toContain('r_1');
    expect(JSON.stringify(report)).not.toContain('r_2');
  });

  it('withholds a row-redacted natural key while deciding and naming its sibling', () => {
    const report = evaluate(
      schema(ACCESS_FIELDS, [qtyRule]),
      { values, redacted: [{ fieldId: 'f_row_key', rowKey: 'r_1' }] },
      {},
    );

    expect(report.rules.map((result) => [result.rowKey, result.status])).toEqual([
      [undefined, 'PASS'],
      ['r_2', 'FAIL'],
    ]);
    expect(JSON.stringify(report)).not.toContain('r_1');
  });
});

describe('a withheld row member is unconfirmed, not absent', () => {
  /**
   * The item scope withholds a member this device may not read by leaving it out of the row it
   * binds, so the question "is it absent?" has no answer from the value tree: the record holds
   * a value the device may not have. The binder must report the member `UNKNOWN`, because every
   * absence-sensitive construct already handles that correctly — `empty` propagates it
   * (`EXPR-9.1.5`), `present`/`absent` answer false to both (`EXPR-9.1.4`, `EXPR-9.1.5`), and
   * `??` never coalesces it (`EXPR-9.1.3`). A genuine absence beside it still answers `empty`
   * true, so the two facts stay distinguishable.
   */
  const PRESENCE_FIELDS: readonly CompiledField[] = [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_note', primitive: 'string', control: 'text' },
        { fieldId: 'f_masked', primitive: 'string', control: 'text' },
        { fieldId: 'f_hidden', primitive: 'string', control: 'text' },
        { fieldId: 'f_wo', primitive: 'string', control: 'text' },
        { fieldId: 'f_absent', primitive: 'string', control: 'text' },
        { fieldId: 'f_echo', primitive: 'string', control: 'text' },
      ],
    },
  ];
  const PRESENCE_VALUES = {
    f_rows: [
      {
        f_row_key: 'r_1',
        f_note: 'READABLE-OK',
        f_masked: 'MASKEDVALUE-1',
        f_hidden: 'HIDDENVALUE-2',
        f_wo: 'WRITEONLYVALUE-3',
        // f_absent is deliberately not in the record
      },
    ],
  };
  const PRESENCE_OVERLAY = {
    accessVersion: 1,
    defaultAccess: 'read_write' as const,
    rules: [
      { kind: 'exact' as const, match: 'f_masked', access: 'masked' as const },
      { kind: 'exact' as const, match: 'f_hidden', access: 'hidden' as const },
      { kind: 'exact' as const, match: 'f_wo', access: 'write_only' as const },
    ],
  };
  const presenceRule = (member: string, op: 'empty' | 'present' | 'absent'): CompiledRule => ({
    ...itemRule({ kind: 'call', op, args: [fieldPath(`$it.${member}`)] }),
    ruleId: `${member}_${op}`,
    targetFieldId: member,
  });
  const echo: CompiledRule = {
    ruleId: 'r_echo',
    kind: 'compute',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_echo',
    evaluateOn: 'client',
    expr: {
      kind: 'coalesce',
      args: [fieldPath('$it.f_masked'), { kind: 'literal', domain: 'string', value: 'FALLBACK' }],
    },
  };
  /** A comprehension over the same array, so the scope built from the read carries the same fact. */
  const allPopulated = (member: string): CompiledRule => ({
    ruleId: `r_all_${member}`,
    kind: 'validate',
    scope: 'array',
    fieldId: 'f_rows',
    severity: 'warn',
    evaluateOn: 'client',
    messageKey: 'validate.row',
    expr: {
      kind: 'call',
      op: 'all',
      args: [
        {
          kind: 'comprehension',
          binder: { name: 'r' },
          source: fieldPath('f_rows'),
          predicate: {
            kind: 'not',
            args: [{ kind: 'call', op: 'empty', args: [fieldPath(`$it.${member}`)] }],
          },
        },
      ],
    },
  });
  const OPS = ['empty', 'present', 'absent'] as const;

  const evaluatePresence = (member: string) =>
    evaluate(
      schema(PRESENCE_FIELDS, [...OPS.map((op) => presenceRule(member, op)), allPopulated(member)]),
      { values: PRESENCE_VALUES, overlay: PRESENCE_OVERLAY },
      {},
    );
  /**
   * The `??` writer in a fixture of its own: an undetermined member makes the whole container
   * read undetermined (`mergeRows`), which is the pre-existing fail-closed answer for a row a
   * writer could not produce, so sharing a record with the presence rules would hide their
   * answers rather than prove them.
   */
  const evaluateEcho = () =>
    evaluate(
      schema(PRESENCE_FIELDS, [echo]),
      { values: PRESENCE_VALUES, overlay: PRESENCE_OVERLAY },
      {},
    );
  const statusOf = (report: ReturnType<typeof evaluate>, ruleId: string): string | undefined =>
    report.rules.find((result) => result.ruleId === ruleId)?.status;
  const echoOf = (report: ReturnType<typeof evaluate>) =>
    report.rules.find((result) => result.ruleId === 'r_echo');

  it.each(['f_masked', 'f_hidden', 'f_wo'] as const)('answers unconfirmed for %s', (member) => {
    const report = evaluatePresence(member);
    expect(statusOf(report, `${member}_empty`)).toBe('UNKNOWN');
    // present/absent are decided booleans: neither is confirmed, so both are false.
    expect(statusOf(report, `${member}_present`)).toBe('FAIL');
    expect(statusOf(report, `${member}_absent`)).toBe('FAIL');
    // The comprehension scope built from the same array read carries the same fact.
    expect(statusOf(report, `r_all_${member}`)).toBe('UNKNOWN');
    // Neither the value nor a decision derived from it travels.
    const bytes = JSON.stringify(report);
    for (const value of ['MASKEDVALUE-1', 'HIDDENVALUE-2', 'WRITEONLYVALUE-3']) {
      expect(bytes).not.toContain(value);
    }
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'ACCESS_DENIED', fieldId: member }),
    );
  });

  it('exports the readable members and never the withheld values', () => {
    const exported = exportSubmission(schema(PRESENCE_FIELDS, []), {
      values: PRESENCE_VALUES,
      overlay: PRESENCE_OVERLAY,
    });
    expect(exported).toEqual({ f_rows: [{ f_row_key: 'r_1', f_note: 'READABLE-OK' }] });
    const bytes = JSON.stringify(exported);
    for (const value of ['MASKEDVALUE-1', 'HIDDENVALUE-2', 'WRITEONLYVALUE-3']) {
      expect(bytes).not.toContain(value);
    }
  });

  it('does not coalesce a withheld member through ??', () => {
    const report = evaluateEcho();
    // `??` must not turn an access refusal into a decided fallback.
    expect(echoOf(report)).toMatchObject({ status: 'UNKNOWN', value: null });
    expect(JSON.stringify(report)).not.toContain('FALLBACK');
    expect(JSON.stringify(report)).not.toContain('MASKEDVALUE-1');
  });

  it('keeps a readable member decidable in the same row', () => {
    const report = evaluatePresence('f_note');
    expect(statusOf(report, 'f_note_empty')).toBe('FAIL');
    expect(statusOf(report, 'f_note_present')).toBe('PASS');
    expect(statusOf(report, 'f_note_absent')).toBe('FAIL');
    expect(statusOf(report, 'r_all_f_note')).toBe('PASS');
  });

  it('keeps a genuinely absent member empty and absent', () => {
    const report = evaluatePresence('f_absent');
    expect(statusOf(report, 'f_absent_empty')).toBe('PASS');
    expect(statusOf(report, 'f_absent_present')).toBe('FAIL');
    expect(statusOf(report, 'f_absent_absent')).toBe('PASS');
  });

  it.each(['f_masked', 'f_hidden', 'f_wo'] as const)(
    'keeps an absent member empty and absent when access to %s is restricted',
    (member) => {
      const report = evaluate(
        schema(PRESENCE_FIELDS, [
          ...OPS.map((op) => presenceRule(member, op)),
          allPopulated(member),
        ]),
        {
          values: { f_rows: [{ f_row_key: 'r_1', f_note: 'READABLE-OK' }] },
          overlay: PRESENCE_OVERLAY,
        },
        {},
      );

      // No value was withheld: the row never held this member. ACCESS-3.1.1 answers presence
      // from metadata, so an access restriction must not manufacture an unknown presence.
      expect(statusOf(report, `${member}_empty`)).toBe('PASS');
      expect(statusOf(report, `${member}_present`)).toBe('FAIL');
      expect(statusOf(report, `${member}_absent`)).toBe('PASS');
      expect(statusOf(report, `r_all_${member}`)).toBe('FAIL');
    },
  );

  it('keeps a row’s withheld members when a nested comprehension rebinds it', () => {
    const report = evaluate(
      schema(PRESENCE_FIELDS, [
        itemRule({
          kind: 'call',
          op: 'all',
          args: [
            {
              kind: 'comprehension',
              binder: { name: 'row' },
              source: { kind: 'list', items: [fieldPath('$it')] },
              predicate: {
                kind: 'call',
                op: 'empty',
                args: [fieldPath('$it.f_masked')],
              },
            },
          ],
        }),
      ]),
      { values: PRESENCE_VALUES, overlay: PRESENCE_OVERLAY },
      {},
    );

    // Wrapping the delivered row in a one-element list does not make its withheld member absent.
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(JSON.stringify(report)).not.toContain('MASKEDVALUE-1');
  });

  it('keeps withheld members when a conditional list rebinds the row', () => {
    const report = evaluate(
      schema(PRESENCE_FIELDS, [
        itemRule({
          kind: 'call',
          op: 'all',
          args: [
            {
              kind: 'comprehension',
              binder: { name: 'row' },
              source: {
                kind: 'if',
                args: [
                  { kind: 'literal', domain: 'boolean', value: true },
                  { kind: 'list', items: [fieldPath('$it')] },
                  { kind: 'list', items: [] },
                ],
              },
              predicate: {
                kind: 'call',
                op: 'empty',
                args: [fieldPath('$it.f_masked')],
              },
            },
          ],
        }),
      ]),
      { values: PRESENCE_VALUES, overlay: PRESENCE_OVERLAY },
      {},
    );

    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(JSON.stringify(report)).not.toContain('MASKEDVALUE-1');
  });

  it('keeps a readable record’s withheld child when a comprehension rebinds the record', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_key' },
        fields: [
          { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_box',
            primitive: 'record',
            fields: [{ fieldId: 'f_inner_note', primitive: 'string', control: 'text' }],
          },
        ],
      },
    ];
    const report = evaluate(
      schema(fields, [
        itemRule({
          kind: 'call',
          op: 'all',
          args: [
            {
              kind: 'comprehension',
              binder: { name: 'box' },
              source: { kind: 'list', items: [fieldPath('$it.f_box')] },
              predicate: {
                kind: 'call',
                op: 'empty',
                args: [fieldPath('$it.f_inner_note')],
              },
            },
          ],
        }),
      ]),
      {
        values: {
          f_rows: [{ f_row_key: 'r_1', f_box: { f_inner_note: 'BOXED-SECRET' } }],
        },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_inner_note', access: 'masked' }],
        },
      },
      {},
    );

    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(JSON.stringify(report)).not.toContain('BOXED-SECRET');
  });

  it('keeps withheld members when a computed array rebinds the rows', () => {
    const fields: readonly CompiledField[] = [
      ...PRESENCE_FIELDS,
      {
        fieldId: 'f_copy',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_key' },
        fields: PRESENCE_FIELDS[0]?.fields ?? [],
      },
    ];
    const copy: CompiledRule = {
      ruleId: 'r_copy',
      kind: 'compute',
      scope: 'field',
      fieldId: 'f_copy',
      evaluateOn: 'client',
      expr: fieldPath('f_rows'),
    };
    const check: CompiledRule = {
      ruleId: 'r_copy_empty',
      kind: 'validate',
      scope: 'array',
      fieldId: 'f_copy',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.row',
      expr: {
        kind: 'call',
        op: 'all',
        args: [
          {
            kind: 'comprehension',
            binder: { name: 'row' },
            source: fieldPath('f_copy'),
            predicate: {
              kind: 'call',
              op: 'empty',
              args: [fieldPath('$it.f_masked')],
            },
          },
        ],
      },
    };
    const readable: CompiledRule = {
      ...check,
      ruleId: 'r_copy_readable',
      expr: {
        kind: 'call',
        op: 'all',
        args: [
          {
            kind: 'comprehension',
            binder: { name: 'row' },
            source: fieldPath('f_copy'),
            predicate: {
              kind: 'call',
              op: 'present',
              args: [fieldPath('$it.f_note')],
            },
          },
        ],
      },
    };
    const report = evaluate(
      schema(fields, [copy, check, readable]),
      { values: PRESENCE_VALUES, overlay: PRESENCE_OVERLAY },
      {},
    );

    expect(statusOf(report, 'r_copy_empty')).toBe('UNKNOWN');
    expect(statusOf(report, 'r_copy_readable')).toBe('PASS');
    expect(JSON.stringify(report)).not.toContain('MASKEDVALUE-1');
  });

  it('keeps withheld members when a row writer merges a computed record', () => {
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_key' },
        fields: [
          { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_box',
            primitive: 'record',
            fields: [{ fieldId: 'f_inner_note', primitive: 'string', control: 'text' }],
          },
          {
            fieldId: 'f_copy',
            primitive: 'record',
            fields: [{ fieldId: 'f_inner_note', primitive: 'string', control: 'text' }],
          },
        ],
      },
    ];
    const copy: CompiledRule = {
      ruleId: 'r_copy_record',
      kind: 'compute',
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId: 'f_copy',
      evaluateOn: 'client',
      expr: fieldPath('$it.f_box'),
    };
    const check: CompiledRule = {
      ...itemRule({
        kind: 'call',
        op: 'empty',
        args: [fieldPath('$it.f_copy.f_inner_note')],
      }),
      ruleId: 'r_copied_record_empty',
      targetFieldId: 'f_copy',
    };
    const sourceCheck: CompiledRule = {
      ...check,
      ruleId: 'r_source_record_empty',
      expr: {
        kind: 'call',
        op: 'empty',
        args: [fieldPath('$it.f_box.f_inner_note')],
      },
    };
    const report = evaluate(
      schema(fields, [copy, check, sourceCheck]),
      {
        values: {
          f_rows: [{ f_row_key: 'r_1', f_box: { f_inner_note: 'BOXED-SECRET' } }],
        },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_inner_note', access: 'masked' }],
        },
      },
      {},
    );

    expect(statusOf(report, 'r_copied_record_empty')).toBe('UNKNOWN');
    expect(statusOf(report, 'r_source_record_empty')).toBe('UNKNOWN');
    expect(JSON.stringify(report)).not.toContain('BOXED-SECRET');
  });

  it('uses the addressed neighbour’s withheld members, not the current row’s', () => {
    const neighbourRule = (ruleId: string, expr: ExprNode): CompiledRule => ({
      ...itemRule(expr),
      ruleId,
    });
    const report = evaluate(
      schema(PRESENCE_FIELDS, [
        neighbourRule('r_next_empty', {
          kind: 'call',
          op: 'empty',
          args: [fieldPath('$next.f_masked')],
        }),
        neighbourRule('r_prev_present', {
          kind: 'call',
          op: 'present',
          args: [fieldPath('$prev.f_masked')],
        }),
      ]),
      {
        values: {
          f_rows: [
            { f_row_key: 'r_1', f_masked: 'ROW-ONE-SECRET' },
            { f_row_key: 'r_2', f_masked: 'readable-two' },
          ],
        },
        access: [{ fieldId: 'f_masked', rowKey: 'r_1', access: 'masked' }],
      },
      {},
    );

    const statuses = (ruleId: string) =>
      report.rules.filter((result) => result.ruleId === ruleId).map((result) => result.status);
    // Row 1's next neighbour is readable; row 2 has no next neighbour. Row 2's predecessor
    // is withheld, while row 1 has no predecessor. Neither question may use the current row.
    expect(statuses('r_next_empty')).toEqual(['FAIL', 'UNKNOWN']);
    expect(statuses('r_prev_present')).toEqual(['FAIL', 'FAIL']);
    expect(JSON.stringify(report)).not.toContain('ROW-ONE-SECRET');
  });

  it('answers UNKNOWN before descending into a record the access answer withholds', () => {
    // A withheld record is removed from the row as a whole, so the record and every path under
    // it are unconfirmed: descending would read the removal as an absence and decide it.
    const fields: readonly CompiledField[] = [
      {
        fieldId: 'f_rows',
        primitive: 'array',
        rowKey: { mode: 'natural', fieldId: 'f_row_key' },
        fields: [
          { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
          { fieldId: 'f_note', primitive: 'string', control: 'text' },
          {
            fieldId: 'f_box',
            primitive: 'record',
            fields: [{ fieldId: 'f_inner_note', primitive: 'string', control: 'text' }],
          },
        ],
      },
    ];
    const ask = (id: string, op: 'empty' | 'present', path: string): CompiledRule => ({
      ruleId: id,
      kind: 'validate',
      scope: 'item',
      fieldId: 'f_rows',
      severity: 'warn',
      evaluateOn: 'client',
      messageKey: 'validate.row',
      expr: { kind: 'call', op, args: [fieldPath(path)] },
    });
    const report = evaluate(
      schema(fields, [
        ask('r_box_empty', 'empty', '$it.f_box'),
        ask('r_box_present', 'present', '$it.f_box'),
        ask('r_inner_empty', 'empty', '$it.f_box.f_inner_note'),
        ask('r_note_present', 'present', '$it.f_note'),
      ]),
      {
        values: {
          f_rows: [
            { f_row_key: 'r_1', f_note: 'READABLE-OK', f_box: { f_inner_note: 'BOXED-SECRET' } },
          ],
        },
        overlay: {
          accessVersion: 1,
          defaultAccess: 'read_write',
          rules: [{ kind: 'exact', match: 'f_box', access: 'masked' }],
        },
      },
      {},
    );
    expect(statusOf(report, 'r_box_empty')).toBe('UNKNOWN');
    expect(statusOf(report, 'r_box_present')).toBe('FAIL');
    expect(statusOf(report, 'r_inner_empty')).toBe('UNKNOWN');
    expect(statusOf(report, 'r_note_present')).toBe('PASS');
    expect(JSON.stringify(report)).not.toContain('BOXED-SECRET');
  });
});

describe('a record a row carries', () => {
  /**
   * A member of a record inside a row is a member of the array: its value lives in the row's
   * cell, so a per-row rule and the derived state must name the same rows and read the same cell.
   */
  const FIELDS: readonly CompiledField[] = [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_box',
          primitive: 'record',
          fields: [{ fieldId: 'f_inner_note', primitive: 'string', control: 'text' }],
        },
      ],
    },
  ];
  const REQUIRED: CompiledRule = {
    ruleId: 'r_note_required',
    kind: 'required',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_inner_note',
    evaluateOn: 'client',
    expr: { kind: 'literal', domain: 'boolean', value: true },
  };
  const INPUT = {
    values: {
      f_rows: [{ f_row_key: 'r1', f_box: { f_inner_note: 'note-1' } }, { f_row_key: 'r2' }],
    },
    overlay: { accessVersion: 1, defaultAccess: 'read_write' as const, rules: [] },
  };

  it('keys the rule result and the derived row by the same rowKey', () => {
    const compiled = schema(FIELDS, [REQUIRED]);
    const report = evaluate(compiled, INPUT, {});
    expect(report.rules.map((result) => result.rowKey)).toEqual(['r1', 'r2']);
    const state = describeFormState(compiled, INPUT);
    const note = state.fields.find((field) => field.fieldId === 'f_inner_note');
    expect(note?.rows?.map((row) => [row.rowKey, row.required, row.missingRequired])).toEqual([
      ['r1', true, 'satisfied'],
      ['r2', true, 'missing'],
    ]);
    expect(note?.rows?.map((row) => row.value)).toEqual([
      { kind: 'value', value: 'note-1' },
      { kind: 'absent' },
    ]);
  });
});

describe('duplicate natural keys respect per-row stateability and stripped read keys', () => {
  const FIELDS: readonly CompiledField[] = [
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
  const VALIDATE: CompiledRule = {
    ruleId: 'r_qty_positive',
    kind: 'validate',
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId: 'f_qty',
    severity: 'block',
    evaluateOn: 'client',
    messageKey: 'm.qty',
    expr: {
      kind: 'compare',
      op: '>',
      args: [fieldPath('$it.f_qty'), { kind: 'literal', domain: 'integer', value: 0 }],
    },
  };

  it('collapses duplicate results without disclosing a later session-written write_only or lifted masked duplicate key', () => {
    const compiled = schema(FIELDS, [VALIDATE]);
    const values = {
      f_rows: [
        { f_row_key: 'dup-visible', f_qty: 1 },
        { f_row_key: 'dup-visible', f_qty: 2 },
        { f_row_key: 'secret-dup', f_qty: 3 },
        { f_row_key: 'secret-dup', f_qty: 4 },
      ],
    };

    // Case 1: session-written write_only key on the second duplicate pair.
    const writeOnlyState = describeFormState(compiled, {
      values,
      access: [
        { fieldId: 'f_rows', access: 'read_write' },
        { fieldId: 'f_row_key', access: 'read_write' },
        { fieldId: 'f_row_key', rowKey: 'secret-dup', access: 'write_only' },
        { fieldId: 'f_qty', access: 'read_write' },
      ],
      sessionWrites: [{ fieldId: 'f_row_key', rowKey: 'secret-dup' }],
    });
    expect(writeOnlyState.verdict).toBe('BLOCKED');
    expect(writeOnlyState.report.rules).toMatchObject([
      { ruleId: 'r_qty_positive', status: 'UNKNOWN' },
    ]);
    expect(writeOnlyState.report.rules[0]?.rowKey).toBeUndefined();
    expect(JSON.stringify(writeOnlyState.report)).not.toContain('secret-dup');
    expect(JSON.stringify(writeOnlyState.blockers)).not.toContain('secret-dup');

    // Case 2: masked key lifted for rule reads via allowMaskedRead.
    const liftedMaskedState = describeFormState(compiled, {
      values,
      overlay: {
        accessVersion: 1,
        defaultAccess: 'read_write',
        allowMaskedRead: ['f_row_key'],
        rules: [{ kind: 'exact', match: 'f_row_key', access: 'masked' }],
      },
    });
    expect(liftedMaskedState.verdict).toBe('BLOCKED');
    expect(liftedMaskedState.report.rules).toMatchObject([
      { ruleId: 'r_qty_positive', status: 'UNKNOWN' },
    ]);
    expect(liftedMaskedState.report.rules[0]?.rowKey).toBeUndefined();
    expect(JSON.stringify(liftedMaskedState.report)).not.toContain('secret-dup');
    expect(JSON.stringify(liftedMaskedState.blockers)).not.toContain('secret-dup');
  });

  it('reads stripped masked and redacted duplicate keys from read.rowKeys without silently dropping them or disclosing keys', () => {
    const compiled = schema(FIELDS, [VALIDATE]);
    const values = {
      f_rows: [
        { f_row_key: 'dup-visible', f_qty: 1 },
        { f_row_key: 'dup-visible', f_qty: 2 },
        { f_row_key: 'masked-dup', f_qty: 3 },
        { f_row_key: 'masked-dup', f_qty: 4 },
      ],
    };

    const maskedState = describeFormState(compiled, {
      values,
      access: [
        { fieldId: 'f_rows', access: 'read_write' },
        { fieldId: 'f_row_key', access: 'read_write' },
        { fieldId: 'f_row_key', rowKey: 'masked-dup', access: 'masked' },
        { fieldId: 'f_qty', access: 'read_write' },
      ],
    });
    expect(maskedState.verdict).toBe('BLOCKED');
    expect(maskedState.report.rules).toMatchObject([
      { ruleId: 'r_qty_positive', status: 'UNKNOWN' },
    ]);
    expect(maskedState.report.rules[0]?.rowKey).toBeUndefined();
    expect(JSON.stringify(maskedState.report)).not.toContain('masked-dup');
    expect(JSON.stringify(maskedState.blockers)).not.toContain('masked-dup');

    const redactedState = describeFormState(compiled, {
      values,
      overlay: { accessVersion: 1, defaultAccess: 'read_write', rules: [] },
      redacted: [{ fieldId: 'f_row_key', rowKey: 'masked-dup' }],
    });
    expect(redactedState.verdict).toBe('BLOCKED');
    expect(redactedState.report.rules).toMatchObject([
      { ruleId: 'r_qty_positive', status: 'UNKNOWN' },
    ]);
    expect(redactedState.report.rules[0]?.rowKey).toBeUndefined();
    expect(JSON.stringify(redactedState.report)).not.toContain('masked-dup');
    expect(JSON.stringify(redactedState.blockers)).not.toContain('masked-dup');
  });
});
