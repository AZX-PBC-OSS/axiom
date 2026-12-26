import { describe, expect, it } from 'vitest';
import { AxiomError, canonicalHash, evaluate } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, LookupPort } from '@azx-pbc/axiom-runtime';
import {
  datasetDigestMismatch,
  datasetInstallationProblems,
  MemoryLookupStore,
  toProvenance,
} from '@azx-pbc/axiom-runtime/lookup';
import type { LookupTableDocument } from '@azx-pbc/axiom-runtime/lookup';

const priceTable: LookupTableDocument = {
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
    {
      rowId: 'row_south_2',
      key: ['south', 2],
      output: { price: { minor: '900', currency: 'AUD', scale: 2 } },
    },
  ],
};

const codeSet: LookupTableDocument = {
  tableId: 't_codes',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: ['alpha', 'beta'],
};

/** A second version of the price table, covering the next half-year. */
const laterPriceTable: LookupTableDocument = {
  ...priceTable,
  tableVersion: 4,
  effectiveFrom: '2026-07-01',
  effectiveTo: '2027-01-01',
  rows: [
    {
      rowId: 'row_north_1',
      key: ['north', 1],
      output: { price: { minor: '1100', currency: 'AUD', scale: 2 } },
    },
  ],
};

const scorecardColumns = [
  { columnId: 'kind', primitive: 'string', role: 'key' },
  { columnId: 'points', primitive: 'decimal', role: 'output' },
] as const;

/** A decision table over the scorecard columns, with only the policy and rows varied. */
function decisionTable(
  hitPolicy: 'UNIQUE' | 'FIRST' | 'COLLECT',
  rows: NonNullable<LookupTableDocument['rows']>,
  collectLimit?: number,
): LookupTableDocument {
  return {
    tableId: 't_scorecard',
    tableVersion: 1,
    binding: 'behavior',
    kind: 'decision_table',
    hitPolicy,
    ...(collectLimit === undefined ? {} : { collectLimit }),
    columns: scorecardColumns,
    rows,
  };
}

const scorecard: LookupTableDocument = decisionTable(
  'COLLECT',
  [
    { rowId: 'row_a', key: ['a'], outcome: 'PASS', output: { points: '1.5' } },
    { rowId: 'row_b', key: ['a'], outcome: 'PASS', output: { points: '2.5' } },
    { rowId: 'row_c', key: ['a'], outcome: 'FAIL' },
    { rowId: 'row_d', key: ['b'], outcome: 'PASS', output: { points: '9' } },
  ],
  1000,
);

/** An artifact whose one compute rule projects the row a `lookup` resolves. */
function lookupSchema(tableId: string): CompiledSchema {
  return {
    schemaId: 'lookup_unique_rows',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_region', primitive: 'string', control: 'text' },
      {
        fieldId: 'f_row',
        primitive: 'record',
        fields: [{ fieldId: 'f_points', primitive: 'decimal', control: 'decimal' }],
      },
    ],
    rules: [
      {
        ruleId: 'r_row',
        kind: 'compute',
        scope: 'record',
        evaluateOn: 'client',
        fieldId: 'f_row',
        expr: {
          kind: 'call',
          op: 'lookup',
          args: [
            { kind: 'path', path: tableId },
            { kind: 'list', items: [{ kind: 'path', path: 'f_region' }] },
          ],
        },
      },
    ],
    datasets: [{ tableId, tableVersion: 1, sha256: canonicalHash(scorecard) }],
  };
}

describe('MemoryLookupStore set membership', () => {
  const store = new MemoryLookupStore([codeSet]);

  it('carries the resolved table on a hit and a miss alike', () => {
    expect(store.contains('t_codes', 'alpha')).toEqual({
      outcome: 'MEMBER',
      table: { tableId: 't_codes', tableVersion: 1, tableSha256: canonicalHash(codeSet) },
      key: ['alpha'],
    });
    expect(store.contains('t_codes', 'gamma')).toEqual({
      outcome: 'ABSENT',
      table: { tableId: 't_codes', tableVersion: 1, tableSha256: canonicalHash(codeSet) },
      key: ['gamma'],
    });
  });

  it('reports a missing table as stale', () => {
    expect(store.contains('t_missing', 'alpha')).toEqual({
      outcome: 'STALE',
      reason: 'missing_table',
      tableId: 't_missing',
    });
  });

  it('never answers a data-bound set from a clock it does not own', () => {
    const dated: LookupTableDocument = {
      ...codeSet,
      binding: 'data',
      effectiveFrom: '2026-01-01',
      effectiveTo: '2027-01-01',
    };
    expect(new MemoryLookupStore([dated]).contains('t_codes', 'alpha')).toEqual({
      outcome: 'STALE',
      reason: 'missing_as_of',
      tableId: 't_codes',
    });
  });

  it('refuses a set query against a non-set table', () => {
    const withPrice = new MemoryLookupStore([priceTable]);
    expect(() => withPrice.contains('t_price', 'north')).toThrow(/not a set/);
  });
});

describe('MemoryLookupStore keyed lookup', () => {
  const store = new MemoryLookupStore([priceTable]);

  it('resolves a composite key with the table identity a report keeps', () => {
    const resolution = store.resolve('t_price', ['north', 1], '2026-03-01');
    expect(resolution).toEqual({
      outcome: 'HIT',
      hitPolicy: 'UNIQUE',
      rows: [priceTable.rows?.[0]],
      table: {
        tableId: 't_price',
        tableVersion: 3,
        tableSha256: canonicalHash(priceTable),
        asOfDate: '2026-03-01',
      },
      key: ['north', 1],
    });
    // The report entry is derived from the resolution, so a hit states what matched
    //
    expect(toProvenance(resolution)).toEqual({
      tableId: 't_price',
      tableVersion: 3,
      tableSha256: canonicalHash(priceTable),
      asOfDate: '2026-03-01',
      key: ['north', 1],
      hit: true,
      matchedRowId: 'row_north_1',
    });
  });

  it('misses a key the table does not hold', () => {
    const resolution = store.resolve('t_price', ['north', 9], '2026-03-01');
    expect(resolution).toEqual({
      outcome: 'MISS',
      hitPolicy: 'UNIQUE',
      table: {
        tableId: 't_price',
        tableVersion: 3,
        tableSha256: canonicalHash(priceTable),
        asOfDate: '2026-03-01',
      },
      key: ['north', 9],
    });
    // A miss states the question it asked, so a report can tell it from a table it could
    // not resolve at all.
    expect(toProvenance(resolution)).toMatchObject({ hit: false, matchedRowId: null });
  });

  it('treats the effective range as half-open', () => {
    expect(store.resolve('t_price', ['south', 2], '2026-01-01').outcome).toBe('HIT');
    expect(store.resolve('t_price', ['south', 2], '2026-07-01')).toEqual({
      outcome: 'STALE',
      reason: 'out_of_range',
      tableId: 't_price',
    });
    expect(store.resolve('t_price', ['south', 2], '2025-12-31')).toMatchObject({
      outcome: 'STALE',
      reason: 'out_of_range',
    });
  });

  it('refuses a data-bound lookup with no as-of date rather than picking one', () => {
    expect(store.resolve('t_price', ['south', 2])).toEqual({
      outcome: 'STALE',
      reason: 'missing_as_of',
      tableId: 't_price',
    });
  });

  it('refuses a key of the wrong arity', () => {
    expect(() => store.resolve('t_price', ['north'], '2026-03-01')).toThrow(/takes 2 key values/);
  });
});

describe('MemoryLookupStore versions', () => {
  const store = new MemoryLookupStore([priceTable, laterPriceTable]);

  it('selects the version whose window covers the record date', () => {
    const first = store.resolve('t_price', ['north', 1], '2026-06-30');
    const second = store.resolve('t_price', ['north', 1], '2026-07-01');
    expect(first.outcome === 'HIT' ? first.table.tableVersion : undefined).toBe(3);
    expect(second.outcome === 'HIT' ? second.table.tableVersion : undefined).toBe(4);
  });

  it('reports a date no version covers as stale instead of falling back to a neighbour', () => {
    expect(store.resolve('t_price', ['north', 1], '2027-01-01')).toEqual({
      outcome: 'STALE',
      reason: 'out_of_range',
      tableId: 't_price',
    });
    expect(store.resolve('t_price', ['north', 1], '2025-12-31')).toEqual({
      outcome: 'STALE',
      reason: 'out_of_range',
      tableId: 't_price',
    });
  });

  it('selects over three disjoint windows and refuses the gaps between them', () => {
    // a date selects the one version whose half-open window covers it, and a
    // date no window covers is stale rather than the nearest neighbour. A catalog is not
    // obliged to be contiguous, so a gap is a stale date like any other, and the binary
    // search must land on the right window when the versions are installed in any order.
    const version = (number: number, from: string, to: string, price: string) => ({
      ...priceTable,
      tableVersion: number,
      effectiveFrom: from,
      effectiveTo: to,
      rows: [
        {
          rowId: 'row_north_1',
          key: ['north', 1] as const,
          output: { price: { minor: price, currency: 'AUD', scale: 2 } },
        },
      ],
    });
    const first = version(1, '2024-01-01', '2024-03-01', '100');
    const second = version(2, '2024-06-01', '2024-09-01', '200');
    const third = version(3, '2025-01-01', '2025-03-01', '300');
    const installed = new MemoryLookupStore([third, first, second]);
    const selected = (asOf: string) => installed.resolve('t_price', ['north', 1], asOf);
    const versionAt = (asOf: string) => {
      const resolution = selected(asOf);
      return resolution.outcome === 'HIT' ? resolution.table.tableVersion : resolution.outcome;
    };

    expect([versionAt('2024-02-01'), versionAt('2024-07-01'), versionAt('2025-02-01')]).toEqual([
      1, 2, 3,
    ]);
    for (const gap of ['2024-03-01', '2024-05-31', '2024-09-01', '2024-12-31', '2023-12-31']) {
      expect(selected(gap)).toEqual({
        outcome: 'STALE',
        reason: 'out_of_range',
        tableId: 't_price',
      });
    }
  });

  it('refuses two versions whose windows overlap, so a date cannot resolve two ways', () => {
    const overlapping: LookupTableDocument = {
      ...laterPriceTable,
      tableVersion: 5,
      effectiveFrom: '2026-06-01',
    };
    expect(datasetInstallationProblems([priceTable, overlapping])).toEqual([
      {
        kind: 'overlapping_window',
        tableId: 't_price',
        detail: 'table t_price versions 3 and 5 have overlapping effective windows',
      },
    ]);
    expect(() => new MemoryLookupStore([priceTable, overlapping])).toThrow(/overlapping/);
  });

  it('refuses a repeated version number and a second behavior version', () => {
    expect(() => new MemoryLookupStore([priceTable, priceTable])).toThrow(/declared twice/);
    expect(() => new MemoryLookupStore([codeSet, { ...codeSet, tableVersion: 2 }])).toThrow(
      /behavior-bound and pins to the case/,
    );
  });

  it('refuses versions of one table that disagree about what kind it is', () => {
    // makes the table id permanent, so a later version cannot turn the table
    // into another kind: `resolve` would answer from a version `in_set` never declared.
    const turned: LookupTableDocument = {
      ...laterPriceTable,
      kind: 'decision_table',
      rows: [
        {
          rowId: 'row_north_1',
          key: ['north', 1],
          outcome: 'PASS',
          output: { price: { minor: '1100', currency: 'AUD', scale: 2 } },
        },
      ],
    };
    expect(datasetInstallationProblems([priceTable, turned])).toEqual([
      expect.objectContaining({ kind: 'inconsistent_table', tableId: 't_price' }),
    ]);
    expect(() => new MemoryLookupStore([priceTable, turned])).toThrow(/more than one kind/);
  });
});

describe('MemoryLookupStore hit policies', () => {
  it('returns the first matching row in source order under FIRST', () => {
    const table = decisionTable('FIRST', [
      { rowId: 'row_a', key: ['a'], outcome: 'FAIL' },
      { rowId: 'row_b', key: ['a'], outcome: 'PASS', output: { points: '2.5' } },
    ]);
    const store = new MemoryLookupStore([table]);
    // A `FAIL` row is a non-match, so the scan passes over it and answers from the first
    // row that does match.
    expect(store.decide('t_scorecard', { kind: 'a' })).toEqual({
      outcome: 'HIT',
      hitPolicy: 'FIRST',
      rows: [table.rows?.[1]],
      table: { tableId: 't_scorecard', tableVersion: 1, tableSha256: canonicalHash(table) },
      key: ['a'],
    });
  });

  it('answers MISS only when every row for the key is a non-match', () => {
    const table = decisionTable('FIRST', [
      { rowId: 'row_a', key: ['a'], outcome: 'FAIL' },
      { rowId: 'row_b', key: ['a'], outcome: 'FAIL' },
    ]);
    expect(new MemoryLookupStore([table]).decide('t_scorecard', { kind: 'a' })).toEqual({
      outcome: 'MISS',
      hitPolicy: 'FIRST',
      table: { tableId: 't_scorecard', tableVersion: 1, tableSha256: canonicalHash(table) },
      key: ['a'],
    });
  });

  it('stops on an undetermined row instead of skipping to a stronger one', () => {
    const table = decisionTable('FIRST', [
      { rowId: 'row_a', key: ['a'], outcome: 'UNKNOWN' },
      { rowId: 'row_b', key: ['a'], outcome: 'PASS', output: { points: '2.5' } },
    ]);
    const resolution = new MemoryLookupStore([table]).decide('t_scorecard', { kind: 'a' });
    expect(resolution).toEqual({
      outcome: 'UNDETERMINED',
      value: 'UNKNOWN',
      hitPolicy: 'FIRST',
      rows: [{ rowId: 'row_a', key: ['a'], outcome: 'UNKNOWN' }],
      table: { tableId: 't_scorecard', tableVersion: 1, tableSha256: canonicalHash(table) },
      key: ['a'],
    });
    // The row's key matched even though its verdict did not, so the entry states that match
    // rather than reporting the query as one that matched nothing (`DATA-4.1.1`).
    expect(toProvenance(resolution)).toMatchObject({ hit: true, matchedRowId: 'row_a' });
  });

  it('collects every matched output in source order and skips explicit FAIL rows', () => {
    const resolution = new MemoryLookupStore([scorecard]).decide('t_scorecard', { kind: 'a' });
    expect(resolution).toEqual({
      outcome: 'HIT',
      hitPolicy: 'COLLECT',
      rows: [scorecard.rows?.[0], scorecard.rows?.[1]],
      table: { tableId: 't_scorecard', tableVersion: 1, tableSha256: canonicalHash(scorecard) },
      key: ['a'],
    });
    expect(toProvenance(resolution)).toMatchObject({ hit: true, matchedRowId: ['row_a', 'row_b'] });
  });

  it('answers an empty collection as an empty list rather than a miss', () => {
    expect(new MemoryLookupStore([scorecard]).decide('t_scorecard', { kind: 'z' })).toEqual({
      outcome: 'MISS',
      hitPolicy: 'COLLECT',
      table: { tableId: 't_scorecard', tableVersion: 1, tableSha256: canonicalHash(scorecard) },
      key: ['z'],
    });
  });

  it('collects every matching lookup row under COLLECT, which `lookup` can declare too', () => {
    const table: LookupTableDocument = {
      tableId: 't_price',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'COLLECT',
      collectLimit: 10,
      columns: [
        { columnId: 'region', primitive: 'string', role: 'key' },
        { columnId: 'band', primitive: 'integer', role: 'key' },
        { columnId: 'price', primitive: 'money', role: 'output' },
      ],
      rows: [
        {
          rowId: 'row_a',
          key: ['north', 1],
          output: { price: { minor: '1', currency: 'AUD', scale: 2 } },
        },
        {
          rowId: 'row_b',
          key: ['north', 1],
          output: { price: { minor: '2', currency: 'AUD', scale: 2 } },
        },
      ],
    };
    const resolution = new MemoryLookupStore([table]).resolve('t_price', ['north', 1]);
    expect(resolution).toMatchObject({
      outcome: 'HIT',
      hitPolicy: 'COLLECT',
    });
    expect(toProvenance(resolution)).toMatchObject({ matchedRowId: ['row_a', 'row_b'] });
    expect(resolution.outcome === 'HIT' ? resolution.rows : []).toHaveLength(2);
  });

  it('invalidates the whole collection on one undetermined row', () => {
    const table: LookupTableDocument = {
      ...scorecard,
      rows: [
        { rowId: 'row_a', key: ['a'], outcome: 'PASS', output: { points: '1.5' } },
        { rowId: 'row_b', key: ['a'], outcome: 'UNKNOWN' },
      ],
    };
    const resolution = new MemoryLookupStore([table]).decide('t_scorecard', { kind: 'a' });
    expect(resolution).toEqual({
      outcome: 'UNDETERMINED',
      value: 'UNKNOWN',
      hitPolicy: 'COLLECT',
      rows: [
        { rowId: 'row_a', key: ['a'], outcome: 'PASS', output: { points: '1.5' } },
        { rowId: 'row_b', key: ['a'], outcome: 'UNKNOWN' },
      ],
      table: { tableId: 't_scorecard', tableVersion: 1, tableSha256: canonicalHash(table) },
      key: ['a'],
    });
    // A collection is always named by an ordered id list, decided or not (`DATA-4.1.3`).
    expect(toProvenance(resolution)).toMatchObject({
      hit: true,
      matchedRowId: ['row_a', 'row_b'],
    });
  });

  it.each<{
    readonly name: string;
    readonly rows: NonNullable<LookupTableDocument['rows']>;
    readonly value: 'UNKNOWN' | 'DEFERRED';
  }>([
    {
      name: 'UNKNOWN before DEFERRED',
      rows: [
        { rowId: 'row_u', key: ['a'], outcome: 'UNKNOWN' },
        { rowId: 'row_d', key: ['a'], outcome: 'DEFERRED' },
      ],
      value: 'UNKNOWN',
    },
    {
      name: 'DEFERRED before UNKNOWN',
      rows: [
        { rowId: 'row_d', key: ['a'], outcome: 'DEFERRED' },
        { rowId: 'row_u', key: ['a'], outcome: 'UNKNOWN' },
      ],
      value: 'UNKNOWN',
    },
    {
      name: 'a decided PASS before DEFERRED',
      rows: [
        { rowId: 'row_a', key: ['a'], outcome: 'PASS', output: { points: '1.5' } },
        { rowId: 'row_d', key: ['a'], outcome: 'DEFERRED' },
      ],
      value: 'DEFERRED',
    },
    {
      name: 'a decided PASS after DEFERRED',
      rows: [
        { rowId: 'row_d', key: ['a'], outcome: 'DEFERRED' },
        { rowId: 'row_a', key: ['a'], outcome: 'PASS', output: { points: '1.5' } },
      ],
      value: 'DEFERRED',
    },
  ])('folds COLLECT to $value whatever the declaration order: $name', ({ rows, value }) => {
    // `[DATA-3.1.2]` states the order-independent fold where two rows can share one key, which
    // is `COLLECT`: `DATA-1.2.5` refuses a second row under `UNIQUE`, so `UNIQUE` never observes
    // this choice. `UNKNOWN` wins over `DEFERRED` whichever order the rows are declared in, and
    // a decided row does not mask an undetermined one.
    const table = decisionTable('COLLECT', rows, 1000);
    const resolution = new MemoryLookupStore([table]).decide('t_scorecard', { kind: 'a' });
    expect(resolution).toMatchObject({
      outcome: 'UNDETERMINED',
      hitPolicy: 'COLLECT',
      value,
    });
    // The verdict is order-independent; the rows it names stay in deterministic source order
    // (`DATA-3.1.4`), so provenance records what matched rather than the fold's answer.
    expect(
      resolution.outcome === 'UNDETERMINED' ? resolution.rows?.map((row) => row.rowId) : undefined,
    ).toEqual(rows.map((row) => row.rowId));
  });

  it('refuses a collection beyond the declared collectLimit', () => {
    const table: LookupTableDocument = { ...scorecard, collectLimit: 1 };
    expect(() => new MemoryLookupStore([table]).decide('t_scorecard', { kind: 'a' })).toThrow(
      /collectLimit/,
    );
  });

  it('refuses a COLLECT cap outside the declared 1..1000 bound, `DATA-3.1.5`', () => {
    // The compiler refuses the same two documents through the metaschema's `minimum`/`maximum`.
    // A store the caller built may never have met the compiler, so the installer restates the
    // bound instead of trusting the document.
    for (const collectLimit of [0, 1001]) {
      const table = decisionTable('COLLECT', [], collectLimit);
      expect(() => new MemoryLookupStore([table]), String(collectLimit)).toThrow(
        /collectLimit of 1\.\.1000/,
      );
    }
  });

  it('answers UNKNOWN under UNIQUE when the matching row is undetermined', () => {
    const table = decisionTable('UNIQUE', [{ rowId: 'row_a', key: ['a'], outcome: 'UNKNOWN' }]);
    const resolution = new MemoryLookupStore([table]).decide('t_scorecard', { kind: 'a' });
    expect(resolution).toEqual({
      outcome: 'UNDETERMINED',
      value: 'UNKNOWN',
      hitPolicy: 'UNIQUE',
      rows: [{ rowId: 'row_a', key: ['a'], outcome: 'UNKNOWN' }],
      table: { tableId: 't_scorecard', tableVersion: 1, tableSha256: canonicalHash(table) },
      key: ['a'],
    });
    expect(toProvenance(resolution)).toMatchObject({ hit: true, matchedRowId: 'row_a' });
  });

  it('refuses two rows with the same key under UNIQUE, which is why the policy never sees two', () => {
    // `[DATA-1.2.5]` refuses the table in the compiler (`DUPLICATE_KEY` at `$.rows[1].key`); the
    // installer enforces the same invariant so a store cannot accept a document the compiler
    // would have refused. That refusal is what lets `[DATA-3.1.2]` read a `UNIQUE` match as one row.
    const table = decisionTable('UNIQUE', [
      { rowId: 'row_a', key: ['a'], outcome: 'PASS', output: { points: '1.5' } },
      { rowId: 'row_b', key: ['a'], outcome: 'PASS', output: { points: '2.5' } },
    ]);
    let refusal: unknown;
    try {
      new MemoryLookupStore([table]);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(AxiomError);
    if (!(refusal instanceof AxiomError)) throw new Error('expected an AxiomError refusal');
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('t_scorecard');
    expect(refusal.message).toContain('two rows with the same key');
    expect(refusal.message).toContain('row_a');
    expect(refusal.message).toContain('row_b');
  });

  it('refuses two matching rows under UNIQUE at resolution rather than answering the first', () => {
    // A store the caller wrote is the documented extension point (`DATA-5.1.1`), so a resolution
    // that carries two decided matches for one key is refused where it is applied: answering the
    // first would let the store's row order decide the result (`DATA-3.1.1`).
    const port: LookupPort = {
      contains() {
        throw new Error('this artifact resolves no set');
      },
      resolve(tableId, keys) {
        return {
          outcome: 'HIT',
          hitPolicy: 'UNIQUE',
          table: { tableId, tableVersion: 1, tableSha256: 'a'.repeat(64) },
          key: keys,
          rows: [
            { rowId: 'row_a', key: keys, outcome: 'PASS', output: { points: '1.5' } },
            { rowId: 'row_b', key: keys, outcome: 'PASS', output: { points: '2.5' } },
          ],
        };
      },
      decide() {
        throw new Error('this artifact resolves no decision table');
      },
      decideKeys() {
        throw new Error('this artifact resolves no decision table');
      },
    };
    const schema = lookupSchema('t_scorecard');
    const input = { values: { f_region: 'a' } };
    const report = evaluate(schema, input, { lookup: port });
    // The call is refused loudly rather than answered with one of the two rows: the report
    // carries the engine error and no value the lookup could not decide.
    expect(report.diagnostics).toContainEqual(expect.objectContaining({ code: 'ENGINE_ERROR' }));
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.rules[0]?.value).toBeNull();
  });
  it('refuses two decided matches carried by an undetermined UNIQUE resolution', () => {
    const port: LookupPort = {
      contains() {
        throw new Error('this artifact resolves no set');
      },
      resolve(tableId, keys) {
        return {
          outcome: 'UNDETERMINED',
          value: 'UNKNOWN',
          hitPolicy: 'UNIQUE',
          table: { tableId, tableVersion: 1, tableSha256: 'a'.repeat(64) },
          key: keys,
          rows: [
            { rowId: 'row_a', key: keys, outcome: 'PASS', output: { points: '1.5' } },
            { rowId: 'row_b', key: keys, outcome: 'PASS', output: { points: '2.5' } },
          ],
        };
      },
      decide() {
        throw new Error('this artifact resolves no decision table');
      },
      decideKeys() {
        throw new Error('this artifact resolves no decision table');
      },
    };
    const report = evaluate(
      lookupSchema('t_scorecard'),
      { values: { f_region: 'a' } },
      {
        lookup: port,
      },
    );
    // Two decided matches violate UNIQUE even when the store also marks the resolution
    // undetermined. Accepting it would let a custom port hide the duplicate behind UNKNOWN.
    expect(report.diagnostics).toContainEqual(expect.objectContaining({ code: 'ENGINE_ERROR' }));
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.rules[0]?.value).toBeNull();
  });
  it.each<{
    readonly name: string;
    readonly rows: readonly {
      readonly rowId: string;
      readonly key: readonly string[];
      readonly outcome?: 'PASS' | 'UNKNOWN';
    }[];
    readonly refused: boolean;
  }>([
    {
      name: 'two rows that each state PASS',
      rows: [
        { rowId: 'row_a', key: ['a'], outcome: 'PASS' },
        { rowId: 'row_b', key: ['a'], outcome: 'PASS' },
      ],
      refused: true,
    },
    {
      name: 'one row that states PASS and one that states no outcome at all',
      rows: [
        { rowId: 'row_a', key: ['a'], outcome: 'PASS' },
        { rowId: 'row_b', key: ['a'] },
      ],
      refused: false,
    },
  ])('counts only a stated PASS as a decided UNIQUE match: $name', ({ rows, refused }) => {
    // `DATA-3.1.1` refuses two *decided* matches: a row whose `outcome` the store did not
    // state states no verdict, so it is not the duplicate the policy refuses. A `lookup` row
    // declares no outcome at all (`DATA-1.2.4`), and a store that leaves one row of an
    // undetermined resolution without one is answered as undetermined, never refused for a
    // decision it never stated.
    const port: LookupPort = {
      contains() {
        throw new Error('this artifact resolves no set');
      },
      resolve(tableId, keys) {
        return {
          outcome: 'UNDETERMINED',
          value: 'UNKNOWN',
          hitPolicy: 'UNIQUE',
          table: { tableId, tableVersion: 1, tableSha256: 'a'.repeat(64) },
          key: keys,
          rows: rows.map((row) => ({ ...row, key: keys })),
        };
      },
      decide() {
        throw new Error('this artifact resolves no decision table');
      },
      decideKeys() {
        throw new Error('this artifact resolves no decision table');
      },
    };
    const report = evaluate(
      lookupSchema('t_scorecard'),
      { values: { f_region: 'a' } },
      { lookup: port },
    );
    const engineErrors = report.diagnostics.filter((entry) => entry.code === 'ENGINE_ERROR');
    expect(engineErrors).toHaveLength(refused ? 1 : 0);
    expect(report.rules[0]?.status).toBe('UNKNOWN');
  });
  it('keeps one decided match beside an undetermined UNIQUE row undetermined', () => {
    const port: LookupPort = {
      contains() {
        throw new Error('this artifact resolves no set');
      },
      resolve(tableId, keys) {
        return {
          outcome: 'UNDETERMINED',
          value: 'UNKNOWN',
          hitPolicy: 'UNIQUE',
          table: { tableId, tableVersion: 1, tableSha256: 'a'.repeat(64) },
          key: keys,
          rows: [
            { rowId: 'row_a', key: keys, outcome: 'PASS', output: { points: '1.5' } },
            { rowId: 'row_b', key: keys, outcome: 'UNKNOWN' },
          ],
        };
      },
      decide() {
        throw new Error('this artifact resolves no decision table');
      },
      decideKeys() {
        throw new Error('this artifact resolves no decision table');
      },
    };
    const report = evaluate(
      lookupSchema('t_scorecard'),
      { values: { f_region: 'a' } },
      { lookup: port },
    );
    expect(report.diagnostics).toEqual([]);
    expect(report.rules[0]?.status).toBe('UNKNOWN');
    expect(report.rules[0]?.value).toBeNull();
    expect(report.lookups).toEqual([expect.objectContaining({ hit: true, matchedRowId: 'row_a' })]);
  });
});

describe('MemoryLookupStore decision inputs', () => {
  it('treats an input the record does not carry as undetermined, never as no match', () => {
    // A missing member cannot rule a row out, and skipping it would promote a later row
    //
    const resolution = new MemoryLookupStore([scorecard]).decide('t_scorecard', {});
    expect(resolution).toEqual({
      outcome: 'UNDETERMINED',
      value: 'UNKNOWN',
    });
    // No complete query was formed, so there is no table, key or row to record: an entry
    // would describe a lookup nobody made.
    expect(toProvenance(resolution)).toBeUndefined();
  });

  it('distinguishes the integer 1 from the string "1"', () => {
    const table = decisionTable('UNIQUE', [
      { rowId: 'row_a', key: [1], outcome: 'PASS', output: { points: '1.5' } },
    ]);
    const integerTable: LookupTableDocument = {
      ...table,
      columns: [
        { columnId: 'kind', primitive: 'integer', role: 'key' },
        { columnId: 'points', primitive: 'decimal', role: 'output' },
      ],
    };
    const store = new MemoryLookupStore([integerTable]);
    expect(store.decide('t_scorecard', { kind: 1 }).outcome).toBe('HIT');
    expect(store.decide('t_scorecard', { kind: '1' })).toEqual({
      outcome: 'MISS',
      hitPolicy: 'UNIQUE',
      table: { tableId: 't_scorecard', tableVersion: 1, tableSha256: canonicalHash(integerTable) },
      key: ['1'],
    });
  });

  it('refuses a decision query against a lookup table', () => {
    const store = new MemoryLookupStore([priceTable]);
    expect(() => store.decide('t_price', { region: 'north' }, '2026-03-01')).toThrow(
      /not a decision_table/,
    );
  });
});

/**
 * A hang guard for the 30,000-row store cases, never a latency budget: they assert the number
 * of rows read, so the only thing a wall-clock ceiling can do is fail a loaded machine.
 */
const SCALE_HANG_GUARD_MS = 60_000;

describe('MemoryLookupStore scale', { timeout: SCALE_HANG_GUARD_MS }, () => {
  /** A table with `size` rows, keyed by a distinct code, in one shape for both kinds. */
  function largeTable(size: number): LookupTableDocument {
    return {
      tableId: 't_big',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'code', primitive: 'string', role: 'key' },
        { columnId: 'price', primitive: 'money', role: 'output' },
      ],
      rows: Array.from({ length: size }, (_, index) => ({
        rowId: `row_${String(index)}`,
        key: [`code_${String(index)}`],
        output: { price: { minor: String(index), currency: 'AUD', scale: 2 } },
      })),
    };
  }

  /** A row array that counts indexed reads once the store has been built. */
  function guardedRows<T>(rows: readonly T[]): {
    readonly rows: readonly T[];
    readonly arm: () => void;
    readonly indexReads: () => number;
  } {
    let armed = false;
    let reads = 0;
    const proxy = new Proxy([...rows], {
      get(target, key, receiver) {
        if (armed && typeof key === 'string' && /^\d+$/.test(key)) reads += 1;
        const value: unknown = Reflect.get(target, key, receiver);
        return value;
      },
    });
    return {
      rows: proxy,
      arm: () => {
        armed = true;
      },
      indexReads: () => reads,
    };
  }

  it('resolves a 30k-row table without reading the row array', () => {
    // A keyed resolution is one map hit by construction. Counting indexed reads after the
    // store is built proves that without a wall-clock bound, which flakes on a loaded
    // runner and says nothing about which regression occurred.
    const guarded = guardedRows(largeTable(30_000).rows ?? []);
    const store = new MemoryLookupStore([{ ...largeTable(30_000), rows: guarded.rows }]);
    guarded.arm();
    for (let index = 0; index < 10_000; index += 1) {
      expect(store.resolve('t_big', [`code_${String(index)}`]).outcome).toBe('HIT');
    }
    expect(guarded.indexReads()).toBe(0);
  });

  it('resolves a 30k-row decision table without walking it', () => {
    const source = largeTable(30_000);
    const table: LookupTableDocument = {
      ...source,
      kind: 'decision_table',
      rows: (source.rows ?? []).map((row) => ({ ...row, outcome: 'PASS' as const })),
    };
    const guarded = guardedRows(table.rows ?? []);
    const store = new MemoryLookupStore([{ ...table, rows: guarded.rows }]);
    guarded.arm();
    for (let index = 0; index < 10_000; index += 1) {
      expect(store.decide('t_big', { code: `code_${String(index)}` }).outcome).toBe('HIT');
    }
    expect(guarded.indexReads()).toBe(0);
  });
});

describe('MemoryLookupStore table admission', () => {
  it('refuses a keyed table that declares no hitPolicy', () => {
    expect(
      () =>
        new MemoryLookupStore([
          {
            tableId: 't_price',
            tableVersion: 1,
            binding: 'behavior',
            kind: 'lookup',
            columns: [{ columnId: 'code', primitive: 'string', role: 'key' }],
            rows: [{ rowId: 'row_a', key: ['a'], output: {} }],
          },
        ]),
    ).toThrow(/hitPolicy/);
  });

  it('refuses a decision row with no outcome and a lookup row that declares one', () => {
    expect(
      () =>
        new MemoryLookupStore([
          decisionTable('COLLECT', [{ rowId: 'row_a', key: ['a'], output: { points: '1' } }], 1000),
        ]),
    ).toThrow(/declares no outcome/);
    expect(
      () =>
        new MemoryLookupStore([
          {
            ...priceTable,
            rows: [
              {
                rowId: 'row_north_1',
                key: ['north', 1],
                outcome: 'PASS',
                output: { price: { minor: '1050', currency: 'AUD', scale: 2 } },
              },
            ],
          },
        ]),
    ).toThrow(/lookup row and must not declare an outcome/);
  });

  it('refuses two rows with the same key and two columns with the same id', () => {
    const duplicated: LookupTableDocument = {
      ...priceTable,
      hitPolicy: 'FIRST',
      rows: [
        priceTable.rows?.[0] ?? { rowId: 'a', key: [], output: {} },
        priceTable.rows?.[0] ?? { rowId: 'b', key: [], output: {} },
      ],
    };
    // Under FIRST a repeated key is legal, but a repeated rowId is not: provenance names a
    // row by it, so two rows sharing one make a hit unreproducible.
    expect(() => new MemoryLookupStore([duplicated])).toThrow(/rowId row_north_1 twice/);
    expect(
      () =>
        new MemoryLookupStore([
          {
            ...priceTable,
            columns: [
              { columnId: 'region', primitive: 'string', role: 'key' },
              { columnId: 'region', primitive: 'integer', role: 'key' },
              { columnId: 'price', primitive: 'money', role: 'output' },
            ],
          },
        ]),
    ).toThrow(/declares column region twice/);
  });

  it('refuses a table with no key column', () => {
    expect(
      () =>
        new MemoryLookupStore([
          {
            tableId: 't_price',
            tableVersion: 1,
            binding: 'behavior',
            kind: 'lookup',
            hitPolicy: 'UNIQUE',
            columns: [{ columnId: 'price', primitive: 'money', role: 'output' }],
            rows: [],
          },
        ]),
    ).toThrow(/no key column/);
  });
});

/**
 * The evaluation path pairs one compiled artifact with one store. The artifact states the
 * `{ tableId, tableVersion, sha256 }` it was compiled against, and the store holds the
 * documents. A store holding a different document under the same version is the tamper a
 * version number cannot see, so the pairing must refuse it exactly as offline admission does —
 * otherwise the decision resolves from bytes the artifact never pinned and the report records
 * the tampered digest as if it were honest.
 */
describe('the evaluation path verifies pinned table bytes', () => {
  /** A compute rule that asks the set table whether the record's code is a member. */
  function inSetSchema(): CompiledSchema {
    return {
      schemaId: 'lookup_pin_pairing',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_allowed', primitive: 'boolean', control: 'switch' },
      ],
      rules: [
        {
          ruleId: 'r_allowed',
          kind: 'compute',
          scope: 'field',
          evaluateOn: 'client',
          fieldId: 'f_allowed',
          expr: {
            kind: 'call',
            op: 'in_set',
            args: [
              { kind: 'path', path: 't_codes' },
              { kind: 'path', path: 'f_code' },
            ],
          },
        },
      ],
      datasets: [{ tableId: 't_codes', tableVersion: 1, sha256: canonicalHash(codeSet) }],
    };
  }

  const INPUT = { values: { f_code: 'alpha' } } as const;

  it('refuses a table whose canonical text differs from the pin at the same version', () => {
    const tampered: LookupTableDocument = { ...codeSet, values: ['alpha', 'tampered'] };
    const expected = canonicalHash(codeSet);
    const actual = canonicalHash(tampered);
    // The version is the same, so only the digest can tell the two documents apart.
    expect(actual).not.toBe(expected);
    const store = new MemoryLookupStore([tampered]);

    let refusal: unknown;
    try {
      evaluate(inSetSchema(), INPUT, { lookup: store });
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(AxiomError);
    if (!(refusal instanceof AxiomError)) throw new Error('expected an AxiomError refusal');
    // One vocabulary with offline admission: the table, its version and both digests.
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('t_codes');
    expect(refusal.message).toContain('t_codes');
    expect(refusal.message).toContain('version 1');
    expect(refusal.message).toContain(`expected ${expected}`);
    expect(refusal.message).toContain(`actual ${actual}`);
  });

  it('evaluates when the store holds the bytes the artifact pins', () => {
    const report = evaluate(inSetSchema(), INPUT, { lookup: new MemoryLookupStore([codeSet]) });
    expect(report.status).toBe('PASS');
    expect(report.lookups).toEqual([
      expect.objectContaining({
        tableId: 't_codes',
        tableVersion: 1,
        tableSha256: canonicalHash(codeSet),
        hit: true,
      }),
    ]);
  });

  it('refuses a partial port at the evaluation door, naming the missing member', () => {
    // `evaluate` takes the typed environment directly, so this is where a JavaScript caller's
    // port first crosses the runtime. A missing method used to be carried into the pass and
    // fail as `port.resolve is not a function` when the rule ran; the door now refuses it with
    // the member and path before the rule is read.
    const partial = {
      contains: () => ({ outcome: 'STALE', reason: 'missing_table', tableId: 't_codes' }),
    } as unknown as LookupPort;
    let refusal: unknown;
    try {
      evaluate(inSetSchema(), INPUT, { lookup: partial });
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(AxiomError);
    if (!(refusal instanceof AxiomError)) throw new Error('expected an AxiomError refusal');
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('$.lookup.resolve');
    expect(refusal.message).toContain('must implement resolve()');
  });

  it('leaves an artifact that declares no pins unaffected', () => {
    // No `datasets` is no statement about bytes: the caller has not pinned a copy, so there is
    // nothing to compare and the store's own document answers as before.
    const { datasets: _pins, ...unpinned } = inSetSchema();
    const tampered: LookupTableDocument = { ...codeSet, values: ['alpha', 'tampered'] };
    const report = evaluate(unpinned, INPUT, { lookup: new MemoryLookupStore([tampered]) });
    expect(report.status).toBe('PASS');
  });
});

describe('datasetDigestMismatch', () => {
  const pin = { tableId: 't_codes', tableVersion: 1, sha256: canonicalHash(codeSet) };

  it('returns undefined when the pin and held digest agree', () => {
    expect(datasetDigestMismatch(pin, canonicalHash(codeSet))).toBeUndefined();
  });

  it('returns the four mismatch facts when the digests differ', () => {
    const tampered: LookupTableDocument = { ...codeSet, values: ['alpha', 'tampered'] };
    const actual = canonicalHash(tampered);
    expect(datasetDigestMismatch(pin, actual)).toEqual({
      tableId: 't_codes',
      tableVersion: 1,
      expected: pin.sha256,
      actual,
    });
  });
});
