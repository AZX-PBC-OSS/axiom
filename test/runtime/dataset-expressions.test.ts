import { describe, expect, it } from 'vitest';
import { compileDataset, compileExpr } from '@azx-pbc/axiom-compiler';
import type { DatasetDeclaration, LookupTableDocument } from '@azx-pbc/axiom-runtime';
import {
  canonicalHash,
  canonicalizeRestricted,
  compareCodePoints,
  evaluate,
} from '@azx-pbc/axiom-runtime';
import type {
  CompiledSchema,
  EvaluationInput,
  ExpressionDeclarations,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';

/**
 * The dataset path end to end: a table document is compiled, the compiled table is loaded
 * into the store, and a rule that names it is evaluated through that store. Nothing here
 * hands the evaluator a table it was not compiled from.
 */

const priceDocument: LookupTableDocument = {
  tableId: 't_price',
  tableVersion: 3,
  binding: 'data',
  kind: 'lookup',
  hitPolicy: 'UNIQUE',
  effectiveFrom: '2026-01-01',
  effectiveTo: '2026-07-01',
  columns: [
    { columnId: 'region', primitive: 'string', role: 'key' },
    { columnId: 'band', primitive: 'integer', role: 'key' },
    { columnId: 'price', primitive: 'money', role: 'output' },
  ],
  rows: [
    {
      rowId: 'row_north_1',
      key: ['north', 1],
      output: { price: { minor: '1050', currency: 'AUD', scale: 2 } },
    },
  ],
};

const scoreDocument: LookupTableDocument = {
  tableId: 't_score',
  tableVersion: 7,
  binding: 'behavior',
  kind: 'decision_table',
  hitPolicy: 'COLLECT',
  collectLimit: 100,
  columns: [
    { columnId: 'kind', primitive: 'string', role: 'key' },
    { columnId: 'points', primitive: 'decimal', role: 'output' },
  ],
  rows: [
    { rowId: 'row_a', key: ['a'], outcome: 'PASS', output: { points: '1.5' } },
    { rowId: 'row_b', key: ['a'], outcome: 'PASS', output: { points: '2.5' } },
    { rowId: 'row_c', key: ['a'], outcome: 'FAIL' },
  ],
};

const codeDocument: LookupTableDocument = {
  tableId: 't_codes',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: ['alpha', 'beta'],
};

/** The declared shape of a table, produced from its document rather than written twice. */
function declarationOf(document: LookupTableDocument): DatasetDeclaration {
  const compiled = compileDataset({ format: 'json', text: JSON.stringify(document) });
  if (!compiled.ok) {
    throw new Error(`the fixture table did not compile: ${compiled.diagnostics[0]?.detail}`);
  }
  return compiled.dataset.declaration;
}

const declarations: ExpressionDeclarations = {
  fields: [
    { fieldId: 'f_code', primitive: 'string' },
    { fieldId: 'f_region', primitive: 'string' },
    { fieldId: 'f_band', primitive: 'integer' },
    { fieldId: 'f_record_date', primitive: 'date' },
    {
      fieldId: 'f_inputs',
      primitive: 'record',
      fields: [{ fieldId: 'kind', primitive: 'string' }],
    },
    // A computed value is written to a field of its own primitive, so the two writers below
    // name a record for the keyed lookup and a decimal for the collected decision table.
    {
      fieldId: 'f_price',
      primitive: 'record',
      fields: [{ fieldId: 'price', primitive: 'money' }],
    },
    { fieldId: 'f_points', primitive: 'decimal' },
    { fieldId: 'f_lookup_count_a', primitive: 'integer' },
    { fieldId: 'f_lookup_count_b', primitive: 'integer' },
  ],
  datasets: [codeDocument, priceDocument, scoreDocument].map(declarationOf),
};

/** A compiled expression's AST, from the real compiler. */
function expr(source: string) {
  const compiled = compileExpr(source, declarations);
  if (!compiled.ok) {
    throw new Error(`\`${source}\` did not compile: ${compiled.diagnostics[0]?.detail}`);
  }
  return compiled.expression.expr;
}

const schema: CompiledSchema = {
  schemaId: 'dataset_expressions',
  schemaVersion: 1,
  exprVersion: 1,
  fields: declarations.fields ?? [],
  rules: [
    {
      ruleId: 'r_member',
      kind: 'validate',
      scope: 'field',
      evaluateOn: 'client',
      fieldId: 'f_code',
      messageKey: 'validation.code',
      expr: expr('in_set(t_codes, f_code)'),
    },
    {
      ruleId: 'r_price',
      kind: 'compute',
      scope: 'field',
      evaluateOn: 'client',
      fieldId: 'f_price',
      expr: expr('lookup(t_price, [f_region, f_band], f_record_date)'),
    },
    {
      ruleId: 'r_points',
      kind: 'compute',
      scope: 'field',
      evaluateOn: 'client',
      fieldId: 'f_points',
      expr: expr('sum(r in decide_keys(t_score, ["a"]): r.points)'),
    },
  ],
};

function store(tables: readonly LookupTableDocument[]): MemoryLookupStore {
  return new MemoryLookupStore(tables);
}

const record: EvaluationInput = {
  values: {
    f_code: 'alpha',
    f_region: 'north',
    f_band: 1,
    f_record_date: '2026-03-01',
    f_inputs: { kind: 'a' },
  },
};

describe('lookup built-ins in an evaluation report', () => {
  const report = evaluate(schema, record, {
    lookup: store([codeDocument, priceDocument, scoreDocument]),
  });

  it('resolves a set, a keyed lookup and a collected decision table', () => {
    const byRule = new Map(report.rules.map((result) => [result.ruleId, result]));
    expect(byRule.get('r_member')?.status).toBe('PASS');
    expect(byRule.get('r_price')?.value).toEqual({
      price: { minor: '1050', currency: 'AUD', scale: 2 },
    });
    expect(byRule.get('r_points')?.value).toBe('4');
  });

  it('records every resolution, hit or miss', () => {
    // Three resolutions reached a table: a keyed lookup, a collected decision table and a
    // set test. Each one records what it resolved against and whether it matched, so the
    // report can reproduce the question as well as the answer.
    expect(report.lookups).toContainEqual({
      tableId: 't_price',
      tableVersion: 3,
      // The digest of the document that answered.
      tableSha256: canonicalHash(priceDocument),
      key: ['north', 1],
      hit: true,
      matchedRowId: 'row_north_1',
      asOfDate: '2026-03-01',
    });
    expect(report.lookups).toContainEqual({
      tableId: 't_score',
      tableVersion: 7,
      tableSha256: canonicalHash(scoreDocument),
      key: ['a'],
      hit: true,
      // A collection records its ordered matched row ids.
      matchedRowId: ['row_a', 'row_b'],
    });
    expect(report.lookups).toContainEqual({
      tableId: 't_codes',
      tableVersion: 1,
      tableSha256: canonicalHash(codeDocument),
      // A set test records its value as a one-entry key.
      key: ['alpha'],
      hit: true,
      matchedRowId: null,
    });
    expect(report.lookups).toHaveLength(3);
    // The entries are canonically sorted, so the report hash does not depend on the order
    // the rules ran in.
    const texts = report.lookups.map((entry) => canonicalizeRestricted(entry));
    expect([...texts].sort(compareCodePoints)).toEqual(texts);
    expect(report.diagnostics).toEqual([]);
  });

  it('reads only the fields an expression names, never the table names', () => {
    // a table name is an identifier, not a field, so it must not appear in
    // the rule's `fields` or in the access projection the report carries.
    expect(report.rules.find((result) => result.ruleId === 'r_member')?.fields).toEqual([
      { fieldId: 'f_code' },
    ]);
    expect(report.access.map((entry) => entry.fieldId)).not.toContain('t_codes');
  });
});

describe('a table the store cannot resolve', () => {
  it('reports STALE_DATA and answers UNKNOWN when the record date is outside every window', () => {
    const report = evaluate(
      schema,
      { ...record, values: { ...record.values, f_record_date: '2027-03-01' } },
      { lookup: store([codeDocument, priceDocument, scoreDocument]) },
    );
    expect(report.rules.find((result) => result.ruleId === 'r_price')).toMatchObject({
      status: 'UNKNOWN',
      value: null,
    });
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'STALE_DATA',
        params: { tableId: 't_price', reason: 'out_of_range' },
      }),
    );
    // The stale entry states the table and why; the other two tables still resolved.
    expect(report.lookups).toContainEqual({ tableId: 't_price', reason: 'out_of_range' });
    expect(
      report.lookups.filter((entry) => 'tableVersion' in entry && entry.tableId === 't_price'),
    ).toEqual([]);
  });

  it('reports a missing table rather than treating membership as decided', () => {
    const report = evaluate(schema, record, {
      lookup: store([priceDocument, scoreDocument]),
    });
    expect(report.rules.find((result) => result.ruleId === 'r_member')?.status).toBe('UNKNOWN');
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'STALE_DATA',
        params: { tableId: 't_codes', reason: 'missing_table' },
      }),
    );
    // A table that could not resolve records the reason and no version or digest
    //
    expect(report.lookups).toContainEqual({ tableId: 't_codes', reason: 'missing_table' });
  });

  it('defers a lookup whose record date this device does not hold', () => {
    const report = evaluate(
      schema,
      { ...record, redacted: [{ fieldId: 'f_record_date' }] },
      {
        lookup: store([codeDocument, priceDocument, scoreDocument]),
      },
    );
    expect(report.rules.find((result) => result.ruleId === 'r_price')).toMatchObject({
      status: 'DEFERRED',
      value: null,
    });
    // The lookup key was undetermined, so no query was formed for it: the decision table
    // and the behavior-bound set still resolved.
    expect(report.lookups.map((entry) => entry.tableId)).toEqual(['t_score', 't_codes']);
  });

  it('records a hit once even when two rules resolve the same row', () => {
    const twice: CompiledSchema = {
      ...schema,
      rules: [
        {
          ruleId: 'r_price_a',
          kind: 'compute',
          scope: 'field',
          evaluateOn: 'client',
          fieldId: 'f_lookup_count_a',
          expr: expr('sum(r in [lookup(t_price, [f_region, f_band], f_record_date)]: 1)'),
        },
        {
          ruleId: 'r_price_b',
          kind: 'compute',
          scope: 'field',
          evaluateOn: 'client',
          fieldId: 'f_lookup_count_b',
          expr: expr('sum(r in [lookup(t_price, [f_region, f_band], f_record_date)]: 1)'),
        },
      ],
    };
    const report = evaluate(twice, record, { lookup: store([priceDocument]) });
    expect(report.lookups).toHaveLength(1);
  });

  it('contains a collection beyond its cap to the rule, not the whole report', () => {
    // a hit exceeding the declared cap is `ENGINE_ERROR`, and an engine error
    // is one rule's answer, so the report must still be produced with the
    // rule `UNKNOWN` rather than the evaluation throwing out of `evaluate()`.
    const capped: LookupTableDocument = { ...scoreDocument, collectLimit: 1 };
    const report = evaluate(schema, record, { lookup: store([codeDocument, capped]) });
    expect(report.rules.find((result) => result.ruleId === 'r_points')).toMatchObject({
      status: 'UNKNOWN',
      value: null,
    });
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'ENGINE_ERROR', ruleId: 'r_points' }),
    );
    // The two collected rows exceeded the cap, so neither may be reported as provenance.
    expect(report.lookups.map((entry) => entry.tableId)).not.toContain('t_score');
  });
});

describe('the host record date the environment supplies', () => {
  // An `in_set` may name its own `asOf`; naming none, a data-bound set is
  // exactly the resolution a host record date decides. Two disjoint windows of one table:
  // the window that covers the record date is the membership that answers.
  const codes2026: LookupTableDocument = {
    tableId: 't_window_codes',
    tableVersion: 2,
    binding: 'data',
    kind: 'set',
    effectiveFrom: '2026-01-01',
    effectiveTo: '2026-07-01',
    values: ['alpha', 'beta'],
  };
  const codes2026H2: LookupTableDocument = {
    ...codes2026,
    tableVersion: 3,
    effectiveFrom: '2026-07-01',
    effectiveTo: '2027-01-01',
    values: ['gamma'],
  };

  const windowExpr = (source: string) => {
    const compiled = compileExpr(source, {
      ...declarations,
      datasets: [...(declarations.datasets ?? []), declarationOf(codes2026)],
    });
    if (!compiled.ok) {
      throw new Error(`\`${source}\` did not compile: ${compiled.diagnostics[0]?.detail}`);
    }
    return compiled.expression.expr;
  };

  const windowSchema: CompiledSchema = {
    ...schema,
    rules: [
      {
        ruleId: 'r_codes_no_asof',
        kind: 'validate',
        scope: 'field',
        evaluateOn: 'client',
        fieldId: 'f_code',
        messageKey: 'validation.code',
        expr: windowExpr('in_set(t_window_codes, f_code)'),
      },
      // A behavior-bound table takes no date from anyone: the record date must not turn
      // this as-of-less `decide` into a refusal.
      {
        ruleId: 'r_points_no_asof',
        kind: 'compute',
        scope: 'field',
        evaluateOn: 'client',
        fieldId: 'f_points',
        expr: windowExpr('sum(r in decide_keys(t_score, ["a"]): r.points)'),
      },
    ],
  };

  it('resolves an in_set membership against the record date', () => {
    const report = evaluate(windowSchema, record, {
      lookup: store([codes2026, scoreDocument]),
      recordDate: '2026-03-01',
    });
    expect(report.rules.find((result) => result.ruleId === 'r_codes_no_asof')?.status).toBe('PASS');
    // The set resolved against the host record date and records that date.
    expect(report.lookups).toContainEqual(
      expect.objectContaining({
        tableId: 't_window_codes',
        tableVersion: 2,
        asOfDate: '2026-03-01',
        key: ['alpha'],
        hit: true,
        matchedRowId: null,
      }),
    );
    expect(report.diagnostics).toEqual([]);
  });

  it('selects the version whose window covers the record date', () => {
    const report = evaluate(
      windowSchema,
      { ...record, values: { ...record.values, f_code: 'gamma' } },
      {
        lookup: store([codes2026, codes2026H2, scoreDocument]),
        recordDate: '2026-08-01',
      },
    );
    expect(report.rules.find((result) => result.ruleId === 'r_codes_no_asof')?.status).toBe('PASS');
  });

  it('leaves an in_set on a data-bound set stale without a record date', () => {
    const report = evaluate(windowSchema, record, {
      lookup: store([codes2026, scoreDocument]),
    });
    expect(report.rules.find((result) => result.ruleId === 'r_codes_no_asof')?.status).toBe(
      'UNKNOWN',
    );
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'STALE_DATA',
        params: { tableId: 't_window_codes', reason: 'missing_as_of' },
      }),
    );
  });

  it('reports a record date outside every window as stale, never a neighbouring version', () => {
    const report = evaluate(windowSchema, record, {
      lookup: store([codes2026, scoreDocument]),
      recordDate: '2027-06-01',
    });
    expect(report.rules.find((result) => result.ruleId === 'r_codes_no_asof')?.status).toBe(
      'UNKNOWN',
    );
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'STALE_DATA',
        params: { tableId: 't_window_codes', reason: 'out_of_range' },
      }),
    );
  });

  it('pays the record date to a behavior-bound table, which does not need it', () => {
    const report = evaluate(windowSchema, record, {
      lookup: store([codes2026, scoreDocument]),
      recordDate: '2026-03-01',
    });
    expect(report.rules.find((result) => result.ruleId === 'r_points_no_asof')?.value).toBe('4');
    expect(report.lookups.find((entry) => entry.tableId === 't_score')).not.toHaveProperty(
      'asOfDate',
    );
  });

  it('leaves an as-of-less lookup undetermined even when the environment supplies a record date', () => {
    // makes a data-bound `lookup`/`decide` name its own as-of, so the host
    // record date is the `in_set` channel alone. Filling an absent as-of from it would
    // answer a call the artifact states it cannot date, turning an undetermined result into
    // a decision — the one way this new channel could widen beyond its contract.
    const withoutDate = Object.fromEntries(
      Object.entries(record.values).filter(([fieldId]) => fieldId !== 'f_record_date'),
    );
    const report = evaluate(
      schema,
      { values: withoutDate },
      { lookup: store([codeDocument, priceDocument, scoreDocument]), recordDate: '2026-03-01' },
    );
    expect(report.rules.find((result) => result.ruleId === 'r_price')).toMatchObject({
      status: 'UNKNOWN',
      value: null,
    });
    expect(report.lookups.map((entry) => entry.tableId)).not.toContain('t_price');
  });

  it('leaves an explicit as-of exactly where the expression put it', () => {
    // The record date is the host's answer for a call that carries no date. A `lookup`
    // that names its own `asOf` reads that, whatever the environment supplies beside it.
    const report = evaluate(
      schema,
      { ...record, values: { ...record.values, f_record_date: '2027-03-01' } },
      {
        lookup: store([priceDocument, scoreDocument]),
        recordDate: '2026-03-01',
      },
    );
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'STALE_DATA',
        params: { tableId: 't_price', reason: 'out_of_range' },
      }),
    );
  });

  it('refuses a record date no civil date can carry', () => {
    const report = evaluate(windowSchema, record, {
      lookup: store([codes2026, scoreDocument]),
      recordDate: '2026-02-30',
    });
    expect(report.rules.find((result) => result.ruleId === 'r_codes_no_asof')?.status).toBe(
      'UNKNOWN',
    );
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'ENGINE_ERROR', ruleId: 'r_codes_no_asof' }),
    );
  });
});
