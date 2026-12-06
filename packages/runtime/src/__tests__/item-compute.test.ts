import { describe, expect, it } from 'vitest';
import {
  canonicalizeRestricted,
  createEngine,
  evaluate,
  exportSubmission,
  inspectDeps,
} from '@azx-pbc/axiom-runtime';
import { wireValidations } from '@azx-pbc/axiom-runtime/testing';
import type {
  AccessOverlay,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  EvaluationInput,
  ExprNode,
  EvaluationReport,
  RuleResult,
} from '@azx-pbc/axiom-runtime';

/**
 * Per-row writes on an `item`-scoped `compute`, `spec/semantics/rules-v1.md` `RULES-1.1.11`.
 *
 * A writer names `fieldId` = the array and `targetFieldId` = one of its rows' direct members.
 * The value is recorded at `(targetFieldId, rowKey)`, so one row's answer never names an array
 * position and never replaces a sibling's value.
 */

const KEY = 'f_row_key';

const ROW_FIELDS: readonly CompiledField[] = [
  { fieldId: KEY, primitive: 'string', control: 'text' },
  { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_prev_total', primitive: 'integer', control: 'integer' },
  { fieldId: 'f_flag', primitive: 'boolean', control: 'checkbox' },
  { fieldId: 'f_note', primitive: 'string', control: 'text' },
];

function fields(members: readonly CompiledField[]): readonly CompiledField[] {
  return [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: KEY },
      fields: members,
    },
  ];
}

function schema(
  rowFields: readonly CompiledField[],
  rules: readonly CompiledRule[],
): CompiledSchema {
  return {
    schemaId: 'test_item_compute',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      ...fields(rowFields),
      { fieldId: 'f_signature', primitive: 'signature_ref', control: 'signature_capture' },
    ],
    rules,
  };
}

const path = (value: string): ExprNode => ({ kind: 'path', path: value });
const integer = (value: number): ExprNode => ({ kind: 'literal', domain: 'integer', value });
const nullLiteral: ExprNode = { kind: 'literal', domain: 'null', value: null };
const stringLiteral = (value: string): ExprNode => ({ kind: 'literal', domain: 'string', value });
const multiply = (left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'call',
  op: '*',
  args: [left, right],
});
const present = (expr: ExprNode): ExprNode => ({ kind: 'call', op: 'present', args: [expr] });
const ifThenElse = (condition: ExprNode, whenTrue: ExprNode, whenFalse: ExprNode): ExprNode => ({
  kind: 'if',
  args: [condition, whenTrue, whenFalse],
});
const equal = (left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op: '==',
  args: [left, right],
});
const atLeast = (left: ExprNode, right: ExprNode): ExprNode => ({
  kind: 'compare',
  op: '>=',
  args: [left, right],
});

function itemRule(
  ruleId: string,
  kind: 'compute' | 'validate',
  targetFieldId: string,
  expr: ExprNode,
): CompiledRule {
  if (kind === 'compute') {
    return {
      ruleId,
      kind,
      scope: 'item',
      fieldId: 'f_rows',
      targetFieldId,
      evaluateOn: 'client',
      expr,
    };
  }
  return {
    ruleId,
    kind,
    scope: 'item',
    fieldId: 'f_rows',
    targetFieldId,
    severity: 'warn',
    evaluateOn: 'client',
    messageKey: 'validate.row',
    expr,
  };
}

const rowTotal = itemRule(
  'r_row_total',
  'compute',
  'f_total',
  multiply(path('$it.f_qty'), integer(2)),
);

/** An item rule that reads the written member, so it can only pass when the overlay is applied. */
const readsRowTotal = (ruleId: string): CompiledRule =>
  itemRule(ruleId, 'validate', 'f_qty', atLeast(path('$it.f_total'), integer(0)));

/** A whole-list aggregate: it reads the same array a third time, from the record scope. */
const rowCount: CompiledRule = {
  ruleId: 'r_row_count',
  kind: 'validate',
  scope: 'array',
  fieldId: 'f_rows',
  severity: 'block',
  evaluateOn: 'client',
  messageKey: 'validate.row',
  expr: atLeast({ kind: 'call', op: 'len', args: [path('f_rows')] }, integer(0)),
};

const rowNote = itemRule(
  'r_row_note',
  'compute',
  'f_note',
  ifThenElse(path('$it.f_flag'), nullLiteral, stringLiteral('fallback')),
);

function rowsInput(rows: readonly Record<string, unknown>[]): EvaluationInput {
  return { values: { f_rows: rows } };
}

function resultFor(report: EvaluationReport, ruleId: string): readonly RuleResult[] {
  return report.rules.filter((result) => result.ruleId === ruleId);
}

function exportedRows(exported: Readonly<Record<string, unknown>>): readonly unknown[] {
  const rows = exported['f_rows'];
  if (!Array.isArray(rows)) throw new Error('the exported submission carries no f_rows list');
  return rows;
}

describe('item-scoped computed writes', () => {
  it('exports each row’s own value and leaves a sibling’s edit untouched', () => {
    const artifact = schema(ROW_FIELDS, [rowTotal]);
    const input = rowsInput([
      { [KEY]: 'a', f_qty: 2, f_total: 999, f_note: 'keep a' },
      { [KEY]: 'b', f_qty: 3, f_total: 999, f_note: 'edited b' },
    ]);

    const report = evaluate(artifact, input, {});
    expect(
      resultFor(report, 'r_row_total').map(({ rowKey, status, value }) => ({
        rowKey,
        status,
        value,
      })),
    ).toEqual([
      { rowKey: 'a', status: 'PASS', value: 4 },
      { rowKey: 'b', status: 'PASS', value: 6 },
    ]);

    // The submitted `f_total` is stale for both rows: the writer is the sole authority.
    expect(exportedRows(exportSubmission(artifact, input, {}))).toEqual([
      { [KEY]: 'a', f_qty: 2, f_total: 4, f_note: 'keep a' },
      { [KEY]: 'b', f_qty: 3, f_total: 6, f_note: 'edited b' },
    ]);
  });

  it('orders two row writers by the member each writes, not by the array', () => {
    const artifact = schema(ROW_FIELDS, [
      itemRule(
        'r_prev_total',
        'compute',
        'f_prev_total',
        ifThenElse(present(path('$prev.f_total')), path('$prev.f_total'), integer(0)),
      ),
      rowTotal,
    ]);
    const inspection = inspectDeps(artifact);
    expect(inspection.ok).toBe(true);
    if (!inspection.ok) return;
    // Two members of one array are two writers, keyed by their target member.
    expect(
      inspection.report.computed.map((entry) => [entry.ruleId, entry.fieldId, entry.scope]),
    ).toEqual([
      ['r_row_total', 'f_total', 'item'],
      ['r_prev_total', 'f_prev_total', 'item'],
    ]);
    expect(inspection.report.computed[1]?.readsComputed).toEqual(['f_total']);
  });

  it('keeps a row’s stored value while that row’s override is active', () => {
    const artifact = schema(ROW_FIELDS, [
      {
        ruleId: 'r_row_default',
        kind: 'defaultCompute',
        scope: 'item',
        fieldId: 'f_rows',
        targetFieldId: 'f_total',
        overrideFieldId: 'f_flag',
        evaluateOn: 'client',
        expr: multiply(path('$it.f_qty'), integer(2)),
      },
    ]);
    const input = rowsInput([
      { [KEY]: 'a', f_qty: 2, f_flag: true, f_total: 999 },
      { [KEY]: 'b', f_qty: 3, f_total: 999 },
    ]);

    const report = evaluate(artifact, input, {});
    expect(
      resultFor(report, 'r_row_default').map(({ rowKey, status, value }) => ({
        rowKey,
        status,
        value,
      })),
    ).toEqual([
      { rowKey: 'a', status: 'PASS', value: 999 },
      { rowKey: 'b', status: 'PASS', value: 6 },
    ]);
    expect(exportedRows(exportSubmission(artifact, input, {}))).toEqual([
      { [KEY]: 'a', f_qty: 2, f_flag: true, f_total: 999 },
      { [KEY]: 'b', f_qty: 3, f_total: 6 },
    ]);
  });

  it('exports a decided null and omits an undetermined row rather than the submission', () => {
    const artifact = schema(ROW_FIELDS, [rowNote]);
    const input = rowsInput([
      { [KEY]: 'a', f_flag: true, f_note: 'stale a' },
      { [KEY]: 'b', f_note: 'stale b' },
    ]);

    const report = evaluate(artifact, input, {});
    expect(
      resultFor(report, 'r_row_note').map(({ rowKey, status, value }) => ({
        rowKey,
        status,
        value,
      })),
    ).toEqual([
      { rowKey: 'a', status: 'PASS', value: null },
      { rowKey: 'b', status: 'UNKNOWN', value: null },
    ]);

    const [first, second] = exportedRows(exportSubmission(artifact, input, {}));
    // `null` is the empty value of the domain, so it travels as a decided value.
    expect(first).toEqual({ [KEY]: 'a', f_flag: true, f_note: null });
    // The undetermined row has no value the writer approved: the submitted text never leaks.
    expect(second).toEqual({ [KEY]: 'b' });
    expect(second).not.toHaveProperty('f_note', 'stale b');
  });

  it('fails closed when a carried signature covers a withheld row value', () => {
    const artifact = schema(ROW_FIELDS, [rowNote]);
    const input: EvaluationInput = {
      values: {
        f_rows: [{ [KEY]: 'a', f_flag: true }, { [KEY]: 'b' }],
        // The signature binds row `b`'s `f_note`, which the undetermined writer withholds.
        f_signature: {
          id: 'sig_1',
          mediaRefId: 'media_1',
          signerRole: 'OWNER',
          signedAt: '2026-01-01T00:00:00.000Z',
          schemaVersion: 1,
          coveredTargets: [{ fieldId: 'f_note', rowKey: 'b' }],
          dataHash: 'a'.repeat(64),
          status: 'SIGNED',
        },
      },
    };
    let thrown: unknown = undefined;
    try {
      exportSubmission(artifact, input, {});
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({
      code: 'SIGNATURE_COVER_EXCLUDED',
      path: '$.values.f_signature',
    });
  });

  it('changes exactly one row when one submitted row changes', () => {
    const artifact = schema(ROW_FIELDS, [rowTotal]);
    const before = rowsInput([
      { [KEY]: 'a', f_qty: 2 },
      { [KEY]: 'b', f_qty: 3 },
    ]);
    const after = rowsInput([
      { [KEY]: 'a', f_qty: 5 },
      { [KEY]: 'b', f_qty: 3 },
    ]);

    const beforeValues = resultFor(evaluate(artifact, before, {}), 'r_row_total').map(
      (result) => result.value,
    );
    const afterValues = resultFor(evaluate(artifact, after, {}), 'r_row_total').map(
      (result) => result.value,
    );
    expect(beforeValues).toEqual([4, 6]);
    expect(afterValues).toEqual([10, 6]);
    // Exactly one row's answer differed, and its position names the row that changed.
    expect(afterValues.filter((value, index) => value !== beforeValues[index])).toEqual([10]);

    const beforeRows = exportedRows(exportSubmission(artifact, before, {}));
    const afterRows = exportedRows(exportSubmission(artifact, after, {}));
    expect(afterRows[0]).not.toEqual(beforeRows[0]);
    // The sibling row is byte-for-byte untouched.
    expect(afterRows[1]).toEqual(beforeRows[1]);
  });

  it('lets $it, $prev and $next read the computed members of their own and neighbouring rows', () => {
    const artifact = schema(ROW_FIELDS, [
      // Declared after the rule that reads it on purpose: the graph, not declaration order,
      // decides that the total is settled before the neighbour reads it.
      itemRule(
        'r_prev_total',
        'compute',
        'f_prev_total',
        ifThenElse(present(path('$prev.f_total')), path('$prev.f_total'), integer(0)),
      ),
      itemRule(
        'r_own_total',
        'validate',
        'f_total',
        equal(path('$it.f_total'), multiply(path('$it.f_qty'), integer(2))),
      ),
      itemRule(
        'r_next_total',
        'validate',
        'f_total',
        equal(path('$next.f_total'), multiply(path('$next.f_qty'), integer(2))),
      ),
      rowTotal,
    ]);
    const input = rowsInput([
      { [KEY]: 'a', f_qty: 2 },
      { [KEY]: 'b', f_qty: 3 },
    ]);

    const report = evaluate(artifact, input, {});
    expect(resultFor(report, 'r_row_total').map((result) => [result.rowKey, result.value])).toEqual(
      [
        ['a', 4],
        ['b', 6],
      ],
    );
    // The second row's `$prev` is the first row's computed total, not its submitted member.
    expect(
      resultFor(report, 'r_prev_total').map((result) => [
        result.rowKey,
        result.status,
        result.value,
      ]),
    ).toEqual([
      ['a', 'PASS', 0],
      ['b', 'PASS', 4],
    ]);
    // `$it` sees this row's computed member in both rows.
    expect(resultFor(report, 'r_own_total').map((result) => result.status)).toEqual([
      'PASS',
      'PASS',
    ]);
    // `$next` sees the next row's computed member; the last row has no neighbour.
    expect(resultFor(report, 'r_next_total').map((result) => result.status)).toEqual([
      'PASS',
      'UNKNOWN',
    ]);

    // The neighbour-derived write travels in the export, and the first row's predecessor is
    // absent, so the row records its decided fallback.
    expect(exportedRows(exportSubmission(artifact, input, {}))).toEqual([
      { [KEY]: 'a', f_qty: 2, f_total: 4, f_prev_total: 0 },
      { [KEY]: 'b', f_qty: 3, f_total: 6, f_prev_total: 4 },
    ]);
  });

  it('does not expose a submitted row value while its server-tier writer is deferred', () => {
    const deferredTotal: CompiledRule = { ...rowTotal, evaluateOn: 'server' };
    const checkTotal = itemRule(
      'r_check_total',
      'validate',
      'f_total',
      equal(path('$it.f_total'), integer(999)),
    );
    const artifact = schema(ROW_FIELDS, [deferredTotal, checkTotal]);
    const input = rowsInput([{ [KEY]: 'a', f_qty: 2, f_total: 999 }]);

    const report = evaluate(artifact, input, {});
    expect(resultFor(report, 'r_row_total')).toHaveLength(1);
    expect(resultFor(report, 'r_row_total')[0]).toMatchObject({
      status: 'DEFERRED',
      value: null,
    });
    // The client does not hold the writer's answer, so the stale submitted value cannot
    // satisfy another rule while the export correctly withholds it.
    expect(resultFor(report, 'r_check_total').map((result) => result.status)).toEqual(['DEFERRED']);
    expect(exportedRows(exportSubmission(artifact, input, {}))).toEqual([{ [KEY]: 'a', f_qty: 2 }]);
  });

  it('fails closed when a row cannot be keyed and never exports the submitted member', () => {
    const keyless: readonly CompiledField[] = [
      { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
      { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
    ];
    const noNaturalKey: CompiledSchema = {
      schemaId: 'test_item_compute_key',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_rows',
          primitive: 'array',
          fields: keyless,
        },
      ],
      rules: [
        {
          ruleId: 'r_row_total',
          kind: 'compute',
          scope: 'item',
          fieldId: 'f_rows',
          targetFieldId: 'f_total',
          evaluateOn: 'client',
          expr: multiply(path('$it.f_qty'), integer(2)),
        },
        {
          ruleId: 'r_check_total',
          kind: 'validate',
          scope: 'array',
          fieldId: 'f_rows',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.row',
          expr: equal(
            {
              kind: 'call',
              op: 'sum',
              args: [
                {
                  kind: 'comprehension',
                  binder: { name: 'row' },
                  source: path('f_rows'),
                  valueExpr: path('$it.f_total'),
                },
              ],
            },
            integer(999),
          ),
        },
      ],
    };
    const input = rowsInput([{ f_qty: 2, f_total: 999 }]);

    const report = evaluate(noNaturalKey, input, {});
    expect(resultFor(report, 'r_row_total').map((result) => result.status)).toEqual(['UNKNOWN']);
    expect(resultFor(report, 'r_check_total').map((result) => result.status)).toEqual(['UNKNOWN']);
    // The writer produced no value for the row, so the stale submission is omitted.
    expect(exportedRows(exportSubmission(noNaturalKey, input, {}))).toEqual([{ f_qty: 2 }]);

    // A declared natural key a row fails to carry fails closed the same way.
    const missingKey = schema(
      [
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
      ],
      [rowTotal],
    );
    const missingInput = rowsInput([{ f_qty: 2, f_total: 999 }]);
    const missingReport = evaluate(missingKey, missingInput, {});
    expect(resultFor(missingReport, 'r_row_total').map((result) => result.status)).toEqual([
      'UNKNOWN',
    ]);
    expect(exportedRows(exportSubmission(missingKey, missingInput, {}))).toEqual([{ f_qty: 2 }]);
  });

  it('validates a writer-affected array once for the whole pass', () => {
    // Three item rules and a whole-list aggregate read the same fifty-row array in one
    // evaluation. The submission is copied and checked once; each read re-applies the writer's
    // rows over that answer. The count is the gate: a second and a third item rule add no wire
    // validation, where validating per read would copy all fifty rows twice more.
    const oneReader = schema(ROW_FIELDS, [rowTotal, readsRowTotal('r_qty_0'), rowCount]);
    const threeReaders = schema(ROW_FIELDS, [
      rowTotal,
      readsRowTotal('r_qty_0'),
      readsRowTotal('r_qty_1'),
      readsRowTotal('r_qty_2'),
      rowCount,
    ]);
    const input = rowsInput(
      Array.from({ length: 50 }, (_, index) => ({ [KEY]: `r_${String(index)}`, f_qty: index })),
    );
    // The first evaluation derives the artifact's indexes; the counted one is the pass under
    // test, exactly as `scale.test.ts` counts a pass rather than a warm-up.
    evaluate(oneReader, input, {});
    evaluate(threeReaders, input, {});

    const validationsOf = (artifact: CompiledSchema): number => {
      const before = wireValidations();
      evaluate(artifact, input, {});
      return wireValidations() - before;
    };
    expect(validationsOf(oneReader)).toBe(validationsOf(threeReaders));

    // Re-applying the overlay per read is the other half of the contract: every one of those
    // rules reads `$it.f_total`, which exists only because the writer put it in the row.
    const report = evaluate(threeReaders, input, {});
    for (const ruleId of ['r_qty_0', 'r_qty_1', 'r_qty_2']) {
      expect(resultFor(report, ruleId).map((result) => result.status)).toEqual(
        Array.from({ length: 50 }, () => 'PASS'),
      );
    }
    expect(resultFor(report, 'r_row_total').map((result) => result.value)).toEqual(
      Array.from({ length: 50 }, (_, index) => index * 2),
    );
    expect(evaluate(threeReaders, input, {}).reportHash).toBe(report.reportHash);
  });
});

/**
 * The naive oracle: hydrate every row from the submitted record by evaluating one writer at a
 * time, in fresh evaluations, until the row set stops changing. It carries no dependency order
 * and no overlay across writers, so it is an independent assembly of the same per-row writes
 * `exportSubmission` projects. The engine's own `evaluateAllNaive()` assembler belongs to the
 * reactive engine and is not part of this stateless layer.
 */
function evaluateAllNaive(
  artifact: CompiledSchema,
  input: EvaluationInput,
): readonly Readonly<Record<string, unknown>>[] {
  const writers = (artifact.rules ?? []).filter(
    (rule) =>
      (rule.kind === 'compute' || rule.kind === 'defaultCompute') &&
      rule.scope === 'item' &&
      rule.fieldId !== undefined &&
      rule.targetFieldId !== undefined,
  );
  const keyMember = KEY;
  const targets = new Set(
    writers.flatMap((rule) => (rule.targetFieldId === undefined ? [] : [rule.targetFieldId])),
  );
  const submitted = input.values['f_rows'];
  const initial = Array.isArray(submitted) ? submitted : [];
  let hydrated = initial.map((value) => {
    const row: Record<string, unknown> = isRow(value) ? { ...value } : {};
    // A sole writer never falls back to a submitted member, so the oracle starts without one.
    for (const target of targets) delete row[target];
    return row;
  });

  const limit = 4 * writers.length + 4;
  for (let pass = 0; pass < limit; pass += 1) {
    let changed = false;
    for (const writer of writers) {
      const stepInput: EvaluationInput = {
        ...input,
        values: { ...input.values, f_rows: hydrated },
      };
      const report = evaluate({ ...artifact, rules: [writer] }, stepInput, {});
      for (const result of report.rules) {
        if (result.rowKey === undefined || writer.targetFieldId === undefined) continue;
        const index = hydrated.findIndex((row) => row[keyMember] === result.rowKey);
        if (index === -1) continue;
        const row = hydrated[index];
        if (row === undefined) continue;
        if (result.status === 'PASS') {
          const next = result.value ?? null;
          if (
            Object.hasOwn(row, writer.targetFieldId) &&
            canonicalizeRestricted(row[writer.targetFieldId]) === canonicalizeRestricted(next)
          ) {
            continue;
          }
          hydrated[index] = { ...row, [writer.targetFieldId]: next };
          changed = true;
        } else if (Object.hasOwn(row, writer.targetFieldId)) {
          const without: Record<string, unknown> = { ...row };
          delete without[writer.targetFieldId];
          hydrated[index] = without;
          changed = true;
        }
      }
    }
    if (!changed) return hydrated;
  }
  return hydrated;
}

function isRow(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

describe('naive whole-record parity', () => {
  it('agrees with the dependency-ordered pass on every per-row case', () => {
    const neighbour = schema(ROW_FIELDS, [
      itemRule(
        'r_prev_total',
        'compute',
        'f_prev_total',
        ifThenElse(present(path('$prev.f_total')), path('$prev.f_total'), integer(0)),
      ),
      rowTotal,
    ]);
    const cases: readonly {
      readonly artifact: CompiledSchema;
      readonly input: EvaluationInput;
    }[] = [
      {
        artifact: schema(ROW_FIELDS, [rowTotal]),
        input: rowsInput([
          { [KEY]: 'a', f_qty: 2, f_total: 999 },
          { [KEY]: 'b', f_qty: 3, f_total: 999 },
        ]),
      },
      {
        artifact: neighbour,
        input: rowsInput([
          { [KEY]: 'a', f_qty: 2, f_total: 999 },
          { [KEY]: 'b', f_qty: 3, f_total: 999 },
        ]),
      },
      {
        artifact: neighbour,
        input: rowsInput([
          { [KEY]: 'a', f_qty: 4 },
          { [KEY]: 'b', f_qty: 7 },
        ]),
      },
      {
        artifact: neighbour,
        input: rowsInput([{ [KEY]: 'a', f_qty: 1 }]),
      },
      {
        artifact: neighbour,
        input: rowsInput([]),
      },
      {
        artifact: schema(ROW_FIELDS, [rowNote]),
        input: rowsInput([
          { [KEY]: 'a', f_flag: true, f_note: 'stale a' },
          { [KEY]: 'b', f_note: 'stale b' },
        ]),
      },
    ];

    for (const { artifact, input } of cases) {
      expect(evaluateAllNaive(artifact, input)).toEqual(
        exportedRows(exportSubmission(artifact, input, {})),
      );
    }
  });
});

describe('an assigned row reads the computed members of its own row', () => {
  /**
   * `rowKey.mode: "assigned"` names a row by the manifest id rather than by a member, and
   * `RULES-1.1.10` says the item scope reads the row through its binders exactly as it does for
   * a natural key: a writer's `(targetFieldId, rowKey)` entry is the row's value, so a second
   * writer or a check that reads `$it.<target>` must see it (`IDENT-2.1.4`).
   */
  const OPEN: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };
  const ASSIGNED_FIELDS: readonly CompiledField[] = [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'assigned' },
      fields: [
        { fieldId: 'f_qty', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_total', primitive: 'integer', control: 'integer' },
        { fieldId: 'f_tax', primitive: 'integer', control: 'integer' },
      ],
    },
  ];
  const total: CompiledRule = itemRule(
    'r_total',
    'compute',
    'f_total',
    multiply(path('$it.f_qty'), integer(2)),
  );
  const tax: CompiledRule = itemRule('r_tax', 'compute', 'f_tax', {
    kind: 'call',
    op: '+',
    args: [path('$it.f_total'), integer(1)],
  });
  const readsTotal: CompiledRule = itemRule(
    'r_reads_total',
    'validate',
    'f_qty',
    equal(path('$it.f_total'), multiply(path('$it.f_qty'), integer(2))),
  );
  /** A whole-list aggregate over the same computed member, from the container scope. */
  const containerSeesTotals: CompiledRule = {
    ruleId: 'r_container_totals',
    kind: 'validate',
    scope: 'array',
    fieldId: 'f_rows',
    severity: 'warn',
    evaluateOn: 'client',
    messageKey: 'validate.row',
    expr: equal(
      {
        kind: 'call',
        op: 'count_where',
        args: [
          {
            kind: 'comprehension',
            binder: { name: 'r' },
            source: path('f_rows'),
            predicate: atLeast(path('$it.f_total'), integer(0)),
          },
        ],
      },
      integer(2),
    ),
  };
  const ARTIFACT: CompiledSchema = {
    schemaId: 'test_item_compute_assigned',
    schemaVersion: 1,
    exprVersion: 1,
    fields: ASSIGNED_FIELDS,
    rules: [total, tax, readsTotal, containerSeesTotals],
  };

  function openSession(): ReturnType<typeof createEngine> {
    let minted = 0;
    return createEngine(ARTIFACT, {
      input: { values: { f_rows: [{ f_qty: 3 }, { f_qty: 4 }] }, overlay: OPEN },
      ports: {
        idFactory: () => {
          minted += 1;
          return `row-${String(minted)}`;
        },
      },
    });
  }

  const statuses = (session: ReturnType<typeof createEngine>): readonly unknown[] =>
    session
      .report()
      .rules.filter(
        (result) => result.ruleId === 'r_reads_total' || result.ruleId === 'r_container_totals',
      )
      .map((result) => [result.ruleId, result.rowKey, result.status]);

  it('chains a second writer from the first and states both computed values', () => {
    const session = openSession();
    const values = session
      .report()
      .rules.filter((result) => result.ruleId === 'r_total' || result.ruleId === 'r_tax')
      .map((result) => [result.ruleId, result.rowKey, result.value]);
    expect(values).toEqual([
      ['r_tax', 'row-1', 7],
      ['r_tax', 'row-2', 9],
      ['r_total', 'row-1', 6],
      ['r_total', 'row-2', 8],
    ]);
    // The chained write travels: the second writer read the first's value, not the submission.
    expect(exportedRows(session.exportSubmission())).toEqual([
      { f_qty: 3, f_total: 6, f_tax: 7 },
      { f_qty: 4, f_total: 8, f_tax: 9 },
    ]);
    expect(statuses(session)).toEqual([
      ['r_container_totals', undefined, 'PASS'],
      ['r_reads_total', 'row-1', 'PASS'],
      ['r_reads_total', 'row-2', 'PASS'],
    ]);
  });
});
