import { describe, expect, it } from 'vitest';
import {
  compile,
  compileDataset,
  compileDatasetInstallation,
  compileExpr,
  diffDatasets,
  narrowCsvDatasetDeclaration,
} from '@azx-pbc/axiom-compiler';
import type {
  CompiledDatasetDeclaration,
  CsvDatasetDeclaration,
  DatasetCompileResult,
  DatasetDiagnostic,
} from '@azx-pbc/axiom-compiler';
import type { LookupTableDocument } from '@azx-pbc/axiom-runtime';
import {
  canonicalHash,
  canonicalizeRestricted,
  compareCodePoints,
  parseLookupTableDocument,
} from '@azx-pbc/axiom-runtime';
import { DATASET_LIMITS } from '@azx-pbc/axiom-runtime/lookup';
import {
  MAX_DATASET_CELL_BYTES,
  MAX_DATASET_COLUMNS,
  MAX_DATASET_INPUT_BYTES,
  MAX_DATASET_ROWS,
} from '../datasets/limits.js';

/** A data-bound price table document, in the form the compiler emits. */
const priceJson = JSON.stringify({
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
});

const csvDeclaration: CsvDatasetDeclaration = {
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
};

const priceCsv = [
  'rowId,region,band,price',
  'row_north_1,north,1,"{""minor"":""1050"",""currency"":""AUD"",""scale"":2}"',
  'row_south_2,south,2,"{""minor"":""900"",""currency"":""AUD"",""scale"":2}"',
].join('\n');

/** The diagnostics a refusal carried, failing loudly when the document compiled. */
function refusal(result: DatasetCompileResult): readonly DatasetDiagnostic[] {
  if (result.ok) throw new Error('expected the dataset to be refused');
  return result.diagnostics;
}

/**
 * A substring matcher typed as the `detail` string it stands in for. A diagnostic's prose
 * gains wording as messages are refined, so each assertion pins the cause it names rather
 * than the whole sentence.
 */
function detailContaining(text: string): string {
  return expect.stringContaining(text) as unknown as string;
}

/**
 * A CSV compiled through the one dataset entry point, so the front-end the tests exercise is
 * the surface a caller has.
 */
function csv(text: string, declaration: CsvDatasetDeclaration): DatasetCompileResult {
  return compileDataset({ format: 'csv', text, declaration });
}

/** The compiled document, failing loudly with the diagnostics when it was refused. */
function compiled(result: DatasetCompileResult): LookupTableDocument {
  if (!result.ok) {
    throw new Error(
      `expected the dataset to compile:\n${result.diagnostics
        .map((entry) => `${entry.code} ${entry.path}: ${entry.detail}`)
        .join('\n')}`,
    );
  }
  return result.dataset.document;
}

/** One field replaced in the price document, to hold a single defect at a time. */
function withPrice(patch: Record<string, unknown>): string {
  return JSON.stringify({ ...JSON.parse(priceJson), ...patch });
}

describe('JSON dataset compilation', () => {
  it('compiles a data-bound lookup with its columns, rows and declared shape', () => {
    const result = compileDataset({ format: 'json', text: priceJson });
    const document = compiled(result);
    expect(result.ok ? result.dataset.declaration : undefined).toEqual({
      tableId: 't_price',
      tableVersion: 3,
      sha256: canonicalHash(document),
      kind: 'lookup',
      binding: 'data',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'region', primitive: 'string', role: 'key' },
        { columnId: 'band', primitive: 'integer', role: 'key' },
        { columnId: 'price', primitive: 'money', role: 'output' },
      ],
    });
    expect(document.rows).toHaveLength(2);
  });

  it('compiles a set table into its declared membership domain', () => {
    const document = compiled(
      compileDataset({
        format: 'json',
        text: JSON.stringify({
          tableId: 't_codes',
          tableVersion: 1,
          binding: 'behavior',
          kind: 'set',
          values: ['alpha', 'beta'],
        }),
      }),
    );
    expect(document.values).toEqual(['alpha', 'beta']);
  });

  it('refuses a document that is not restricted JSON', () => {
    const diagnostics = refusal(
      compileDataset({ format: 'json', text: '{"tableId":"t_a","tableId":"t_b"}' }),
    );
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'JSON_INGEST_ERROR',
        path: '$',
        detail: detailContaining('duplicate object member'),
      }),
    );
  });

  it.each<{
    readonly name: string;
    readonly text: string;
    readonly expected: DatasetDiagnostic;
  }>([
    {
      name: 'a decimal key spelled non-canonically',
      text: JSON.stringify({
        tableId: 't_rate',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'lookup',
        hitPolicy: 'UNIQUE',
        columns: [
          { columnId: 'rate', primitive: 'decimal', role: 'key' },
          { columnId: 'band', primitive: 'string', role: 'output' },
        ],
        rows: [{ rowId: 'row_a', key: ['1.50'], output: { band: 'a' } }],
      }),
      expected: {
        code: 'INVALID_CELL',
        path: '$.rows[0].key[0]',
        detail: detailContaining('canonical decimal'),
        row: 1,
        column: 'rate',
      },
    },
    {
      name: 'an impossible date key',
      text: JSON.stringify({
        tableId: 't_rate',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'lookup',
        hitPolicy: 'UNIQUE',
        columns: [
          { columnId: 'from', primitive: 'date', role: 'key' },
          { columnId: 'band', primitive: 'string', role: 'output' },
        ],
        rows: [{ rowId: 'row_a', key: ['2026-02-30'], output: { band: 'a' } }],
      }),
      expected: {
        code: 'INVALID_CELL',
        path: '$.rows[0].key[0]',
        detail: detailContaining('civil date'),
        row: 1,
        column: 'from',
      },
    },
    {
      name: 'an output member the table does not declare',
      text: withPrice({ rows: [{ rowId: 'row_a', key: ['north', 1], output: { band: 'x' } }] }),
      expected: {
        code: 'INVALID_ROW',
        path: '$.rows[0].output',
        detail: detailContaining('do not match the declared output columns'),
        row: 1,
      },
    },
    {
      name: 'a key of the wrong arity',
      text: withPrice({
        rows: [
          {
            rowId: 'row_a',
            key: ['north'],
            output: { price: { minor: '1', currency: 'AUD', scale: 2 } },
          },
        ],
      }),
      expected: {
        code: 'INVALID_ROW',
        path: '$.rows[0].key',
        detail: detailContaining('key columns'),
        row: 1,
      },
    },
    {
      name: 'a repeated rowId',
      text: withPrice({
        rows: [
          {
            rowId: 'row_a',
            key: ['north', 1],
            output: { price: { minor: '1', currency: 'AUD', scale: 2 } },
          },
          {
            rowId: 'row_a',
            key: ['south', 2],
            output: { price: { minor: '2', currency: 'AUD', scale: 2 } },
          },
        ],
      }),
      expected: {
        code: 'DUPLICATE_IDENTIFIER',
        path: '$.rows[1].rowId',
        detail: detailContaining('rowId `row_a` is declared more than once'),
        row: 2,
      },
    },
    {
      name: 'a repeated columnId',
      text: withPrice({
        columns: [
          { columnId: 'region', primitive: 'string', role: 'key' },
          { columnId: 'region', primitive: 'integer', role: 'key' },
          { columnId: 'price', primitive: 'money', role: 'output' },
        ],
      }),
      expected: {
        code: 'DUPLICATE_IDENTIFIER',
        path: '$.columns[1].columnId',
        detail: detailContaining('columnId `region` is declared more than once'),
      },
    },
    {
      // `[DATA-1.2.5]`: a `UNIQUE` table refuses two equal keys, naming the second row's key.
      name: 'a duplicate key under UNIQUE',
      text: withPrice({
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
      }),
      expected: {
        code: 'DUPLICATE_KEY',
        path: '$.rows[1].key',
        detail: detailContaining('same key as row 1'),
        row: 2,
      },
    },
    {
      name: 'an empty effective range',
      text: withPrice({ effectiveFrom: '2026-07-01', effectiveTo: '2026-07-01' }),
      expected: {
        code: 'DATASET_INVALID',
        path: '$.effectiveTo',
        detail: detailContaining('empty effective range'),
      },
    },
    {
      name: 'a collect limit beyond the cap',
      text: JSON.stringify({
        tableId: 't_score',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'decision_table',
        hitPolicy: 'COLLECT',
        collectLimit: 5000,
        columns: [
          { columnId: 'kind', primitive: 'string', role: 'key' },
          { columnId: 'points', primitive: 'decimal', role: 'output' },
        ],
        rows: [{ rowId: 'row_a', key: ['a'], outcome: 'PASS', output: { points: '1' } }],
      }),
      expected: {
        code: 'DATASET_INVALID',
        path: '$.collectLimit',
        detail: detailContaining('maximum'),
      },
    },
  ])('refuses $name with the row and column it is in', ({ text, expected }) => {
    const diagnostics = refusal(compileDataset({ format: 'json', text }));
    expect(diagnostics).toContainEqual(expected);
  });

  it('allows a repeated key under COLLECT, which is what the collection is made of', () => {
    const document = compiled(
      compileDataset({
        format: 'json',
        text: JSON.stringify({
          tableId: 't_score',
          tableVersion: 1,
          binding: 'behavior',
          kind: 'decision_table',
          hitPolicy: 'COLLECT',
          collectLimit: 100,
          columns: [
            { columnId: 'kind', primitive: 'string', role: 'key' },
            { columnId: 'points', primitive: 'decimal', role: 'output' },
          ],
          rows: [
            { rowId: 'row_a', key: ['a'], outcome: 'PASS', output: { points: '1' } },
            { rowId: 'row_b', key: ['a'], outcome: 'PASS', output: { points: '2' } },
            { rowId: 'row_c', key: ['a'], outcome: 'FAIL' },
          ],
        }),
      }),
    );
    expect(document.rows).toHaveLength(3);
  });
});

describe('compiler and runtime dataset ingestion agreement', () => {
  const valid = {
    tableId: 't_contract',
    tableVersion: 1,
    binding: 'behavior',
    kind: 'lookup',
    hitPolicy: 'UNIQUE',
    columns: [
      { columnId: 'region', primitive: 'string', role: 'key' },
      { columnId: 'rate', primitive: 'decimal', role: 'output' },
    ],
    rows: [{ rowId: 'row_a', key: ['north'], output: { rate: '1.5' } }],
  };
  const text = (patch: Record<string, unknown> = {}): string =>
    JSON.stringify({ ...valid, ...patch });

  it('admits the same published table at both doors', () => {
    const document = compiled(compileDataset({ format: 'json', text: text() }));
    expect(parseLookupTableDocument(text())).toEqual({ ok: true, document });
  });

  it.each([
    {
      name: 'a repeated column id',
      patch: {
        columns: [
          { columnId: 'region', primitive: 'string', role: 'key' },
          { columnId: 'region', primitive: 'string', role: 'key' },
          { columnId: 'rate', primitive: 'decimal', role: 'output' },
        ],
        rows: [{ rowId: 'row_a', key: ['north', 'north'], output: { rate: '1.5' } }],
      },
    },
    {
      name: 'a repeated row id',
      patch: {
        rows: [
          { rowId: 'row_a', key: ['north'], output: { rate: '1.5' } },
          { rowId: 'row_a', key: ['south'], output: { rate: '2' } },
        ],
      },
    },
    {
      name: 'a key of the wrong arity',
      patch: { rows: [{ rowId: 'row_a', key: ['north', 'extra'], output: { rate: '1.5' } }] },
    },
    {
      name: 'a key outside its column domain',
      patch: {
        columns: [
          { columnId: 'region', primitive: 'integer', role: 'key' },
          { columnId: 'rate', primitive: 'decimal', role: 'output' },
        ],
      },
    },
    {
      name: 'an output outside its column domain',
      patch: { rows: [{ rowId: 'row_a', key: ['north'], output: { rate: 'high' } }] },
    },
    {
      name: 'an outcome on a lookup row',
      patch: {
        rows: [{ rowId: 'row_a', key: ['north'], outcome: 'PASS', output: { rate: '1.5' } }],
      },
    },
    {
      name: 'a PASS decision without output',
      patch: {
        kind: 'decision_table',
        rows: [{ rowId: 'row_a', key: ['north'], outcome: 'PASS' }],
      },
    },
    {
      name: 'output members outside the declared columns',
      patch: {
        rows: [{ rowId: 'row_a', key: ['north'], output: { rate: '1.5', band: 'high' } }],
      },
    },
    {
      name: 'a repeated key under UNIQUE',
      patch: {
        rows: [
          { rowId: 'row_a', key: ['north'], output: { rate: '1.5' } },
          { rowId: 'row_b', key: ['north'], output: { rate: '2' } },
        ],
      },
    },
  ])('refuses $name at both doors', ({ patch }) => {
    const source = text(patch);
    expect(compileDataset({ format: 'json', text: source }).ok, 'compiler').toBe(false);
    expect(parseLookupTableDocument(source).ok, 'runtime').toBe(false);
  });

  it.each<{
    readonly kind: 'lookup' | 'decision_table';
    readonly maxDeclared: number;
  }>([
    { kind: 'lookup', maxDeclared: 255 },
    { kind: 'decision_table', maxDeclared: 254 },
  ])(
    'agrees on the 256 logical column ceiling for $kind ($maxDeclared declared columns)',
    ({ kind, maxDeclared }) => {
      const tableOf = (declaredCount: number): string => {
        const columns = Array.from({ length: declaredCount }, (_unused, index) => ({
          columnId: `c${String(index)}`,
          primitive: 'string',
          role: index === 0 ? 'key' : 'output',
        }));
        const output = Object.fromEntries(
          columns.slice(1).map((column) => [column.columnId, 'ok']),
        );
        const row =
          kind === 'decision_table'
            ? { rowId: 'r0', key: ['k0'], outcome: 'PASS', output }
            : { rowId: 'r0', key: ['k0'], output };
        return JSON.stringify({
          tableId: `t_wide_${kind}`,
          tableVersion: 1,
          binding: 'behavior',
          kind,
          hitPolicy: 'UNIQUE',
          columns,
          rows: [row],
        });
      };

      const atCeiling = tableOf(maxDeclared);
      const compiledDocument = compiled(compileDataset({ format: 'json', text: atCeiling }));
      expect(parseLookupTableDocument(atCeiling)).toEqual({ ok: true, document: compiledDocument });

      const pastCeiling = tableOf(maxDeclared + 1);
      const expectedPath = `$.columns[${String(maxDeclared)}]`;
      const compilerRefusal = refusal(compileDataset({ format: 'json', text: pastCeiling }));
      expect(compilerRefusal).toContainEqual(
        expect.objectContaining({ code: 'DATASET_BOUNDS', path: expectedPath }),
      );
      const runtimeRefusal = parseLookupTableDocument(pastCeiling);
      expect(runtimeRefusal.ok).toBe(false);
      if (runtimeRefusal.ok) return;
      expect(runtimeRefusal.path).toBe(expectedPath);
    },
  );

  it.each<{
    readonly name: string;
    readonly cell: string;
  }>([
    { name: '65,536-byte astral characters', cell: '😀'.repeat(16_384) },
    { name: '65,536-byte three-byte BMP characters', cell: `${'☃'.repeat(21_845)}a` },
  ])('agrees on the 64 KiB UTF-8 cell ceiling for $name', ({ cell }) => {
    expect(Buffer.byteLength(cell, 'utf8')).toBe(DATASET_LIMITS.maxCellBytes);
    const columns = [
      { columnId: 'region', primitive: 'string', role: 'key' },
      { columnId: 'note', primitive: 'string', role: 'output' },
    ];
    const atCeiling = text({
      columns,
      rows: [{ rowId: 'row_a', key: [cell], output: { note: cell } }],
    });
    const compiledDocument = compiled(compileDataset({ format: 'json', text: atCeiling }));
    expect(parseLookupTableDocument(atCeiling)).toEqual({ ok: true, document: compiledDocument });

    const pastCeiling = text({
      columns,
      rows: [{ rowId: 'row_a', key: ['north'], output: { note: `${cell}a` } }],
    });
    expect(refusal(compileDataset({ format: 'json', text: pastCeiling }))).toContainEqual(
      expect.objectContaining({ code: 'DATASET_BOUNDS', path: '$.rows[0].output.note' }),
    );
    const runtimeRefusal = parseLookupTableDocument(pastCeiling);
    expect(runtimeRefusal.ok).toBe(false);
    if (runtimeRefusal.ok) return;
    expect(runtimeRefusal.path).toBe('$.rows[0].output.note');
  });

  it('agrees on the 16 MiB multi-byte UTF-8 input ceiling and straddling crossing offset', () => {
    const head =
      '{"tableId":"t_utf8_input","tableVersion":1,"binding":"behavior","kind":"set","values":[';
    const tail = ']}';
    const entries = 300;
    const overhead = head.length + tail.length + entries * 2 + (entries - 1);
    const payload = DATASET_LIMITS.maxInputBytes - overhead;
    const each = Math.floor(payload / entries);
    const remainder = payload - each * entries;
    const values: string[] = [];
    for (let index = 0; index < entries; index += 1) {
      const size = each + (index < remainder ? 1 : 0);
      values.push(`"${'é'.repeat(Math.floor(size / 2))}${size % 2 === 0 ? '' : 'a'}"`);
    }
    const exactMultiByte = `${head}${values.join(',')}${tail}`;
    expect(Buffer.byteLength(exactMultiByte, 'utf8')).toBe(DATASET_LIMITS.maxInputBytes);

    const compiledDocument = compiled(compileDataset({ format: 'json', text: exactMultiByte }));
    const parsedRuntime = parseLookupTableDocument(exactMultiByte);
    expect(parsedRuntime.ok).toBe(true);
    if (!parsedRuntime.ok) return;
    expect(parsedRuntime.document).toEqual(compiledDocument);

    // One ASCII byte plus whole two-byte characters fill 16,777,215 bytes, so the closing `é`
    // starts at 1-based byte 16,777,216 and crosses the 16 MiB ceiling on its second byte.
    const straddling = `a${'é'.repeat((DATASET_LIMITS.maxInputBytes - 2) / 2)}é`;
    expect(Buffer.byteLength(straddling, 'utf8')).toBe(DATASET_LIMITS.maxInputBytes + 1);

    const compilerRefusal = refusal(compileDataset({ format: 'json', text: straddling }));
    expect(compilerRefusal).toEqual([
      expect.objectContaining({
        code: 'DATASET_BOUNDS',
        path: '$',
        detail: detailContaining('at byte 16777216'),
      }),
    ]);
    const runtimeRefusal = parseLookupTableDocument(straddling);
    expect(runtimeRefusal.ok).toBe(false);
    if (runtimeRefusal.ok) return;
    expect(runtimeRefusal.path).toBe('$');
    expect(runtimeRefusal.reason).toContain('at byte 16777216');
  }, 180_000);
});

describe('the compiler dataset limits against the runtime contract', () => {
  it('derives every MAX_DATASET_* ceiling from DATASET_LIMITS without drift', () => {
    expect(MAX_DATASET_INPUT_BYTES).toBe(DATASET_LIMITS.maxInputBytes);
    expect(MAX_DATASET_ROWS).toBe(DATASET_LIMITS.maxRows);
    expect(MAX_DATASET_COLUMNS).toBe(DATASET_LIMITS.maxColumns);
    expect(MAX_DATASET_CELL_BYTES).toBe(DATASET_LIMITS.maxCellBytes);
  });
});

describe('CSV dataset compilation', () => {
  it('compiles a CSV file into the same table its JSON spelling produces', () => {
    const result = compileDataset({ format: 'csv', text: priceCsv, declaration: csvDeclaration });
    expect(compiled(result)).toEqual(compiled(compileDataset({ format: 'json', text: priceJson })));
  });

  it('compiles a decision table whose outcome column carries the decision', () => {
    const declaration: CsvDatasetDeclaration = {
      tableId: 't_score',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'decision_table',
      hitPolicy: 'FIRST',
      columns: [
        { columnId: 'kind', primitive: 'string', role: 'key' },
        { columnId: 'points', primitive: 'decimal', role: 'output' },
      ],
    };
    const document = compiled(
      csv('rowId,kind,points,outcome\nrow_a,a,1.5,PASS\nrow_b,a,,FAIL\n', declaration),
    );
    expect(document.rows).toEqual([
      { rowId: 'row_a', key: ['a'], outcome: 'PASS', output: { points: '1.5' } },
      // An output section with every cell empty is how a CSV spells a row that produces
      // no result, which permits for a row that is not `PASS`.
      { rowId: 'row_b', key: ['a'], outcome: 'FAIL' },
    ]);
  });

  it('refuses an outcome outside the one rule-outcome vocabulary', () => {
    // The CSV front-end and the scenario evidence read the same four outcomes from
    // `vocabulary.ts`; a local copy could gain a member the other does not. This case fails if the
    // front-end ever stops asking that shared predicate.
    const declaration: CsvDatasetDeclaration = {
      tableId: 't_score',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'decision_table',
      hitPolicy: 'FIRST',
      columns: [
        { columnId: 'kind', primitive: 'string', role: 'key' },
        { columnId: 'points', primitive: 'decimal', role: 'output' },
      ],
    };
    const result = csv('rowId,kind,points,outcome\nrow_a,a,1.5,APPROVED\n', declaration);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'INVALID_CELL',
        detail: expect.stringContaining('PASS, FAIL, UNKNOWN, DEFERRED'),
      }),
    );
  });

  it.each<{
    readonly name: string;
    readonly text: string;
    readonly expected: DatasetDiagnostic;
  }>([
    {
      name: 'a header that does not name the declared columns',
      text: 'rowId,region,level,price\nrow_a,north,1,"{""minor"":""1"",""currency"":""AUD"",""scale"":2}"',
      expected: {
        code: 'INVALID_HEADER',
        path: '$.columns[2].columnId',
        detail: detailContaining('"band"'),
        column: 'band',
      },
    },
    {
      name: 'a row with too few cells',
      text: 'rowId,region,band,price\nrow_a,north,1',
      expected: {
        code: 'INVALID_ROW',
        path: '$.rows[0]',
        detail: detailContaining('3 cells for 4 columns'),
        row: 1,
      },
    },
    {
      name: 'an integer cell that is not canonical',
      text: 'rowId,region,band,price\nrow_a,north,01,"{""minor"":""1"",""currency"":""AUD"",""scale"":2}"',
      expected: {
        code: 'INVALID_CELL',
        path: '$.rows[0].key[1]',
        detail: detailContaining('canonical base-10'),
        row: 1,
        column: 'band',
      },
    },
    {
      // The one spelling the runtime's canonical-integer pattern refuses while a bare
      // `-?[0-9]+` would read it as zero: the CSV front-end applies that pattern, so a cell
      // is an integer under the same rule as a wire value.
      name: 'an integer cell spelled as negative zero',
      text: 'rowId,region,band,price\nrow_a,north,-0,"{""minor"":""1"",""currency"":""AUD"",""scale"":2}"',
      expected: {
        code: 'INVALID_CELL',
        path: '$.rows[0].key[1]',
        detail: detailContaining('canonical base-10'),
        row: 1,
        column: 'band',
      },
    },
    {
      name: 'an integer cell with a leading plus',
      text: 'rowId,region,band,price\nrow_a,north,+1,"{""minor"":""1"",""currency"":""AUD"",""scale"":2}"',
      expected: {
        code: 'INVALID_CELL',
        path: '$.rows[0].key[1]',
        detail: detailContaining('canonical base-10'),
        row: 1,
        column: 'band',
      },
    },
    {
      name: 'a money cell that is not a money object',
      text: 'rowId,region,band,price\nrow_a,north,1,10.50',
      expected: {
        code: 'INVALID_CELL',
        path: '$.rows[0].output.price',
        detail: detailContaining('money'),
        row: 1,
        column: 'price',
      },
    },
  ])('refuses $name', ({ text, expected }) => {
    const diagnostics = refusal(csv(text, csvDeclaration));
    expect(diagnostics).toContainEqual(expect.objectContaining(expected));
  });

  it('places each cell under the column it sits beneath when the roles interleave', () => {
    // orders the key columns among themselves and the output columns among
    // themselves; it never says the keys come first. A declaration may therefore interleave
    // the roles, and the header still names the columns in declaration order, so a cell's
    // position is its position in the declaration and not its rank within its role. Reading
    // it by role rank would put the first output under the second key without a diagnostic,
    // because every column here is a string.
    const declaration: CsvDatasetDeclaration = {
      tableId: 't_band',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'region', primitive: 'string', role: 'key' },
        { columnId: 'band', primitive: 'string', role: 'output' },
        { columnId: 'tier', primitive: 'string', role: 'key' },
      ],
    };
    const text = ['rowId,region,band,tier', 'row_a,north,gold,x'].join('\n');

    expect(compiled(csv(text, declaration)).rows).toEqual([
      { rowId: 'row_a', key: ['north', 'x'], output: { band: 'gold' } },
    ]);
  });

  it('refuses a half-filled output section and names the column that is empty', () => {
    // A CSV has no spelling for "absent", so a row declares its whole output or none of
    // it. The refusal names the column whose cell is empty; naming any other column sends
    // the author to fix a cell that is already correct.
    const declaration: CsvDatasetDeclaration = {
      tableId: 't_band',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'region', primitive: 'string', role: 'key' },
        { columnId: 'band', primitive: 'string', role: 'output' },
        { columnId: 'tier', primitive: 'string', role: 'output' },
      ],
    };
    const diagnostics = refusal(csv('rowId,region,band,tier\nrow_a,north,,x\n', declaration));
    expect(diagnostics).toContainEqual(
      expect.objectContaining({ code: 'INVALID_ROW', row: 1, column: 'band' }),
    );
  });

  it('reads the integer cells the canonical pattern admits', () => {
    // `0` and a negative amount are integers; the front-end asks the runtime's one
    // canonical-integer rule rather than a CSV-local approximation, so a cell is an integer
    // under exactly the rule a wire value and an expression literal are.
    const text = [
      'rowId,region,band,price',
      'row_a,north,0,"{""minor"":""1"",""currency"":""AUD"",""scale"":2}"',
      'row_b,south,-7,"{""minor"":""2"",""currency"":""AUD"",""scale"":2}"',
    ].join('\n');
    expect(compiled(csv(text, csvDeclaration)).rows).toEqual([
      {
        rowId: 'row_a',
        key: ['north', 0],
        output: { price: { minor: '1', currency: 'AUD', scale: 2 } },
      },
      {
        rowId: 'row_b',
        key: ['south', -7],
        output: { price: { minor: '2', currency: 'AUD', scale: 2 } },
      },
    ]);
  });

  it('compiles a CSV declaration whose optional declaration and column members are explicitly undefined', () => {
    const declaration: CsvDatasetDeclaration = {
      tableId: 't_optional_undefined',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      collectLimit: undefined,
      effectiveFrom: undefined,
      effectiveTo: undefined,
      columns: [
        {
          columnId: 'region',
          primitive: 'string',
          role: 'key',
          units: undefined,
          scale: undefined,
        },
        {
          columnId: 'rate',
          primitive: 'integer',
          role: 'output',
          units: undefined,
          scale: undefined,
        },
      ],
    };
    const text = ['rowId,region,rate', 'row_a,north,42'].join('\n');
    const doc = compiled(csv(text, declaration));
    expect(doc.rows).toEqual([{ rowId: 'row_a', key: ['north'], output: { rate: 42 } }]);
    expect(Object.hasOwn(doc, 'collectLimit')).toBe(false);
    expect(Object.hasOwn(doc, 'effectiveFrom')).toBe(false);
    expect(Object.hasOwn(doc, 'effectiveTo')).toBe(false);
  });

  it('refuses a declaration that is not a valid table before reading any row', () => {
    const diagnostics = refusal(csv(priceCsv, { ...csvDeclaration, collectLimit: 2 }));
    expect(diagnostics[0]).toMatchObject({ code: 'DATASET_INVALID' });
  });

  it('refuses a duplicated key under UNIQUE', () => {
    const text = [
      'rowId,region,band,price',
      'row_a,north,1,"{""minor"":""1"",""currency"":""AUD"",""scale"":2}"',
      'row_b,north,1,"{""minor"":""2"",""currency"":""AUD"",""scale"":2}"',
    ].join('\n');
    expect(refusal(csv(text, csvDeclaration))).toContainEqual(
      expect.objectContaining({ code: 'DUPLICATE_KEY', row: 2 }),
    );
  });

  it('ignores a trailing blank line rather than inventing a row', () => {
    expect(compiled(csv(`${priceCsv}\n`, csvDeclaration)).rows).toHaveLength(2);
  });
});

describe('CSV dataset edges', () => {
  /** A table whose output is text, so a cell's own bytes are visible in the compiled row. */
  const noteDeclaration: CsvDatasetDeclaration = {
    tableId: 't_note',
    tableVersion: 1,
    binding: 'behavior',
    kind: 'lookup',
    hitPolicy: 'UNIQUE',
    columns: [
      { columnId: 'region', primitive: 'string', role: 'key' },
      { columnId: 'note', primitive: 'string', role: 'output' },
    ],
  };

  it('keeps a quoted cell that spans two lines as one cell', () => {
    // RFC 4180 quotes are the only way a cell carries a newline. A reader that split the
    // file on line breaks before applying the quoting rules would compile two ragged rows
    // and lose the value the author wrote.
    const text = ['rowId,region,note', 'row_a,north,"line one\nline two"'].join('\r\n');
    expect(compiled(csv(text, noteDeclaration)).rows).toEqual([
      { rowId: 'row_a', key: ['north'], output: { note: 'line one\nline two' } },
    ]);
  });

  it('refuses a declaration that names one columnId twice', () => {
    // A repeated column id makes two cells claim one member, so the row would carry the
    // second value under the first id. The refusal names the declaration member and the
    // repair, not the row the author cannot fix.
    const declaration: CsvDatasetDeclaration = {
      ...noteDeclaration,
      columns: [
        { columnId: 'region', primitive: 'string', role: 'key' },
        { columnId: 'region', primitive: 'string', role: 'key' },
        { columnId: 'note', primitive: 'string', role: 'output' },
      ],
    };
    expect(
      refusal(csv('rowId,region,region,note\nrow_a,north,north,x', declaration)),
    ).toContainEqual({
      code: 'DUPLICATE_IDENTIFIER',
      path: '$.columns[1].columnId',
      detail:
        'columnId `region` is declared more than once in table t_note; choose a `columnId` no other column uses',
    });
  });

  it('refuses a table that declares no key column', () => {
    // A lookup keyed by nothing can only be read by position, which no expression can name.
    const declaration: CsvDatasetDeclaration = {
      ...noteDeclaration,
      columns: [{ columnId: 'note', primitive: 'string', role: 'output' }],
    };
    expect(refusal(csv('rowId,note\nrow_a,x', declaration))).toContainEqual({
      code: 'DATASET_INVALID',
      path: '$.columns',
      detail: 'table t_note declares no key column; declare at least one column with `role: "key"`',
    });
  });

  it('compiles a header with no data rows to a table with no rows', () => {
    // A table with nothing to serve is valid, and its compiled row list must be empty. An
    // invented row from the header would be served as a real answer.
    expect(compiled(csv('rowId,region,note\r\n', noteDeclaration)).rows).toEqual([]);
  });

  it('refuses a header shorter than the declaration before reading a row', () => {
    // The header's width is the table's shape. A header that names fewer columns than the
    // declaration cannot be read cell by cell, so the refusal names the first column the
    // header fails to reach rather than reporting a ragged row for every line in the file.
    expect(refusal(csv('rowId,region', csvDeclaration))).toContainEqual({
      code: 'INVALID_HEADER',
      path: '$.columns',
      detail:
        'the header declares 2 columns but the declaration requires 4: rowId, region, band, price',
      column: 'band',
    });
  });

  it('reports an unterminated quoted field as the row the parser stopped on', () => {
    // A quote that never closes swallows the rest of the file, so there is no complete row to
    // type-check. The parser's own cause and row are carried through rather than the file
    // being read as valid rows with the tail missing.
    expect(refusal(csv('rowId,region,note\nrow_a,north,"open', noteDeclaration))).toContainEqual({
      code: 'INVALID_ROW',
      path: '$.rows',
      detail: 'MissingQuotes: Quoted field unterminated',
      row: 2,
    });
  });

  it('refuses a JSON output cell that is not canonical for its column', () => {
    // The CSV front-end normalises a cell through the same scalar reader; a JSON document
    // states its own values, so a money output written as a bare amount is refused at the
    // member it occupies instead of being coerced.
    const text = withPrice({
      rows: [{ rowId: 'row_a', key: ['north', 1], output: { price: '1050' } }],
    });
    expect(refusal(compileDataset({ format: 'json', text }))).toContainEqual({
      code: 'INVALID_CELL',
      path: '$.rows[0].output.price',
      detail: 'row row_a: money must be an object at $',
      row: 1,
      column: 'price',
    });
  });
});

describe('CSV dataset bounds', () => {
  /** A lookup declaration whose key columns are the names given, all flat strings. */
  function keyTable(names: readonly string[]): CsvDatasetDeclaration {
    return {
      tableId: 't_bounds',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: names.map((columnId) => ({
        columnId,
        primitive: 'string',
        role: 'key',
      })),
    };
  }

  /** One string-keyed table, so a generated file pads exactly one cell per row. */
  const blobTable = keyTable(['blob']);

  /**
   * A one-key CSV of `count` rows totalling exactly `bytes` ASCII bytes.
   *
   * Every key is unique (its prefix is the row index) and no cell crosses the cell bound, so the
   * file is a valid table that differs only in the size being tested.
   */
  function blobTextOfBytes(count: number, bytes: number): string {
    const build = (pad: number, lastExtra: number): string => {
      const lines = ['rowId,blob'];
      for (let index = 0; index < count; index += 1) {
        const prefix = `b${String(index)}`;
        const width = pad + (index === count - 1 ? lastExtra : 0);
        lines.push(`row_${String(index)},${prefix}${'a'.repeat(width)}`);
      }
      return lines.join('\n');
    };
    const fixed = build(0, 0).length;
    const delta = bytes - fixed;
    const pad = Math.floor(delta / count);
    const extra = delta - pad * count;
    const text = build(pad, extra);
    if (text.length !== bytes) throw new Error('the fixture did not reach its size');
    return text;
  }

  /** A CSV of `count` small rows, for the row bound. */
  function rowText(count: number): string {
    const lines = ['rowId,blob'];
    for (let index = 0; index < count; index += 1)
      lines.push(`row_${String(index)},b${String(index)}`);
    return lines.join('\n');
  }

  it('accepts a dataset at the 16 MiB input limit and refuses the next byte', () => {
    const atLimit = blobTextOfBytes(1_000, 16 * 1024 * 1024);
    expect(compiled(csv(atLimit, blobTable)).rows).toHaveLength(1_000);
    expect(refusal(csv(blobTextOfBytes(1_000, 16 * 1024 * 1024 + 1), blobTable))).toEqual([
      expect.objectContaining({
        code: 'CSV_BOUNDS',
        path: '$',
        detail: detailContaining('at byte 16777217'),
      }),
    ]);
  }, 30_000); // Hang guard for a 16 MiB / 1,000-row CSV parse under V8 coverage instrumentation.

  it('refuses a byte-order mark that pushes the dataset past the input limit', () => {
    // The mark is part of the file, so a dataset at the limit plus a mark is over it. Removing
    // the mark before counting would accept three bytes the file carries.
    expect(refusal(csv(`\uFEFF${blobTextOfBytes(1_000, 16 * 1024 * 1024)}`, blobTable))).toEqual([
      expect.objectContaining({
        code: 'CSV_BOUNDS',
        path: '$',
        detail: detailContaining('at byte 16777217'),
      }),
    ]);
    // One mark is ignored when the file is within the limit, exactly as the matrix reader does.
    expect(compiled(csv('\uFEFFrowId,blob\nrow_1,x', blobTable)).rows).toHaveLength(1);
  });

  it('accepts 50,000 data rows and names row 50,001 as the first past the limit', () => {
    expect(compiled(csv(rowText(30_000), blobTable)).rows).toHaveLength(30_000);
    expect(compiled(csv(rowText(50_000), blobTable)).rows).toHaveLength(50_000);
    // A blank line is not a data row, even when it is what a capped parse stopped on, and a table
    // whose rows are interleaved with them is still compiled whole rather than cut at the preview.
    expect(compiled(csv(`${rowText(50_000)}\n\n\n`, blobTable)).rows).toHaveLength(50_000);
    expect(compiled(csv(rowText(50_000).replaceAll('\n', '\n\n'), blobTable)).rows).toHaveLength(
      50_000,
    );
    expect(refusal(csv(rowText(50_001), blobTable))).toEqual([
      expect.objectContaining({
        code: 'CSV_BOUNDS',
        path: '$.rows[50000]',
        row: 50_001,
        detail: detailContaining('row 50001 is the first past the limit'),
      }),
    ]);
    // A file long enough for the capped parse to stop early is refused the same way: the rows
    // past the cap are never materialised, and the report still names the first one.
    expect(refusal(csv(rowText(60_000), blobTable))).toEqual([
      expect.objectContaining({ code: 'CSV_BOUNDS', path: '$.rows[50000]', row: 50_001 }),
    ]);
    expect(refusal(csv(`${rowText(50_001)}\n\n`, blobTable))).toEqual([
      expect.objectContaining({ code: 'CSV_BOUNDS', path: '$.rows[50000]', row: 50_001 }),
    ]);
  }, 60_000);

  it('accepts 256 header columns and refuses a declaration or a header past that', () => {
    const names = Array.from({ length: 255 }, (_unused, index) => `c${String(index)}`);
    const header = ['rowId', ...names].join(',');
    const row = ['row_1', ...names.map((name) => `v_${name}`)].join(',');
    expect(compiled(csv(`${header}\n${row}`, keyTable(names))).rows).toHaveLength(1);

    // The declaration fixes the header's width, so a table that cannot fit is refused before the
    // file is parsed and names the first header column past the limit.
    expect(refusal(csv('rowId,blob\nrow_1,x', keyTable([...names, 'c255'])))).toEqual([
      expect.objectContaining({
        code: 'CSV_BOUNDS',
        path: '$.header[256]',
        column: 'c255',
        detail: detailContaining('the table declares 257 columns'),
      }),
    ]);

    // A file whose own header is wider than any declaration is refused on the header it carries.
    const wideHeader = [
      'rowId',
      'blob',
      ...Array.from({ length: 255 }, (_u, i) => `x${String(i)}`),
    ];
    expect(
      refusal(
        csv(
          `${wideHeader.join(',')}\n${['row_1', 'x', ...wideHeader.slice(2).map(() => 'y')].join(',')}`,
          blobTable,
        ),
      ),
    ).toEqual([
      expect.objectContaining({
        code: 'CSV_BOUNDS',
        path: '$.header[256]',
        column: 'x254',
        detail: detailContaining('the header declares 257 columns'),
      }),
    ]);
  });

  it('accepts a 64 KiB cell and refuses one byte more with its row and column', () => {
    const cell = 'a'.repeat(64 * 1024);
    const rows = compiled(csv(`rowId,blob\nrow_1,${cell}`, blobTable)).rows;
    expect(rows).toHaveLength(1);
    if (rows === undefined) throw new Error('the compiled table states no rows');
    const atLimit = rows[0];
    expect(atLimit?.rowId).toBe('row_1');
    expect(atLimit?.key).toEqual([cell]);
    expect(refusal(csv(`rowId,blob\nrow_1,${cell}a`, blobTable))).toEqual([
      expect.objectContaining({
        code: 'CSV_BOUNDS',
        path: "$.rows[0]['blob']",
        row: 1,
        column: 'blob',
        detail: detailContaining('the cell exceeds the 65536-byte limit'),
      }),
    ]);
    // The header cells carry the same bound, and the refusal still names the column it belongs to.
    expect(refusal(csv(`rowId,${cell}a\nrow_1,x`, blobTable))).toEqual([
      expect.objectContaining({
        code: 'CSV_BOUNDS',
        path: '$.header[1]',
        column: 'blob',
        detail: detailContaining('header column 2 exceeds'),
      }),
    ]);
  });
});

describe('JSON dataset bounds', () => {
  function jsonLookupRows(count: number): string {
    const rows: string[] = [];
    for (let index = 0; index < count; index += 1) {
      rows.push(`{"rowId":"r${String(index)}","key":["k${String(index)}"],"output":{"v":"1"}}`);
    }
    return (
      '{"tableId":"t_json_rows","tableVersion":1,"binding":"behavior","kind":"lookup",' +
      '"hitPolicy":"UNIQUE","columns":[' +
      '{"columnId":"k","primitive":"string","role":"key"},' +
      '{"columnId":"v","primitive":"string","role":"output"}],' +
      `"rows":[${rows.join(',')}]}`
    );
  }

  function jsonSetValues(count: number): string {
    const values: string[] = [];
    for (let index = 0; index < count; index += 1) {
      values.push(`"v${String(index)}"`);
    }
    return (
      '{"tableId":"t_json_set","tableVersion":1,"binding":"behavior","kind":"set",' +
      `"values":[${values.join(',')}]}`
    );
  }

  // A hang guard, not a latency budget: the JSON 16 MiB round trip takes about 15 s under V8
  // coverage on an idle host, so a 30 s bound reported a loaded runner as a hang.
  it('refuses JSON text over 16 MiB with DATASET_BOUNDS before parsing JSON', () => {
    // Deliberately malformed JSON text past 16 MiB proves the byte ceiling fires before the JSON
    // parser runs (emitting DATASET_BOUNDS rather than JSON_INGEST_ERROR).
    const malformedOverLimit = `{${' '.repeat(16 * 1024 * 1024)}`;
    expect(refusal(compileDataset({ format: 'json', text: malformedOverLimit }))).toEqual([
      expect.objectContaining({
        code: 'DATASET_BOUNDS',
        path: '$',
        detail: detailContaining('at byte 16777217'),
      }),
    ]);

    // A valid JSON set document exactly at 16 MiB compiles cleanly; adding a leading BOM pushes
    // it past 16 MiB and refuses before parsing.
    const count = 1_000;
    const prefix =
      '{"tableId":"t_bytes","tableVersion":1,"binding":"behavior","kind":"set","values":[';
    const suffix = ']}';
    const fixed =
      prefix.length +
      suffix.length +
      Array.from({ length: count }, (_u, i) => `"v${String(i)}"`).join(',').length;
    const delta = 16 * 1024 * 1024 - fixed;
    const pad = Math.floor(delta / count);
    const extra = delta - pad * count;
    const entries = Array.from(
      { length: count },
      (_u, i) => `"v${String(i)}${'a'.repeat(pad + (i === count - 1 ? extra : 0))}"`,
    );
    const exactJson = `${prefix}${entries.join(',')}${suffix}`;
    expect(exactJson.length).toBe(16 * 1024 * 1024);
    expect(compiled(compileDataset({ format: 'json', text: exactJson })).values).toHaveLength(
      count,
    );
    expect(refusal(compileDataset({ format: 'json', text: `\uFEFF${exactJson}` }))).toEqual([
      expect.objectContaining({
        code: 'DATASET_BOUNDS',
        path: '$',
        detail: detailContaining('at byte 16777217'),
      }),
    ]);
  }, 180_000);

  it('accepts 30,000 and 50,000 JSON lookup rows and refuses row 50,001 with DATASET_BOUNDS', () => {
    expect(
      compiled(compileDataset({ format: 'json', text: jsonLookupRows(30_000) })).rows,
    ).toHaveLength(30_000);
    expect(
      compiled(compileDataset({ format: 'json', text: jsonLookupRows(50_000) })).rows,
    ).toHaveLength(50_000);
    expect(refusal(compileDataset({ format: 'json', text: jsonLookupRows(50_001) }))).toEqual([
      expect.objectContaining({
        code: 'DATASET_BOUNDS',
        path: '$.rows[50000]',
        row: 50_001,
        detail: detailContaining('row 50001 is the first past the limit'),
      }),
    ]);
  }, 60_000);

  it('accepts 50,000 JSON set entries and refuses entry 50,001 with DATASET_BOUNDS', () => {
    expect(
      compiled(compileDataset({ format: 'json', text: jsonSetValues(50_000) })).values,
    ).toHaveLength(50_000);
    expect(refusal(compileDataset({ format: 'json', text: jsonSetValues(50_001) }))).toEqual([
      expect.objectContaining({
        code: 'DATASET_BOUNDS',
        path: '$.values[50000]',
        detail: detailContaining('entry 50001 is the first past the limit'),
      }),
    ]);
  }, 60_000);

  it('enforces 256 logical columns on JSON lookup and decision_table documents', () => {
    const lookupColumns = Array.from({ length: 255 }, (_unused, index) => ({
      columnId: `c${String(index)}`,
      primitive: 'string',
      role: index === 0 ? 'key' : 'output',
    }));
    const lookupRowOutput = Object.fromEntries(
      lookupColumns.slice(1).map((column) => [column.columnId, 'x']),
    );
    const legalLookup = {
      tableId: 't_wide_lookup',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: lookupColumns,
      rows: [{ rowId: 'r0', key: ['k0'], output: lookupRowOutput }],
    };
    expect(
      compiled(compileDataset({ format: 'json', text: JSON.stringify(legalLookup) })).columns,
    ).toHaveLength(255);
    expect(
      refusal(
        compileDataset({
          format: 'json',
          text: JSON.stringify({
            ...legalLookup,
            columns: [...lookupColumns, { columnId: 'c255', primitive: 'string', role: 'output' }],
          }),
        }),
      ),
    ).toEqual([
      expect.objectContaining({
        code: 'DATASET_BOUNDS',
        path: '$.columns[255]',
        column: 'c255',
        detail: detailContaining('257 logical columns'),
      }),
    ]);

    const decisionColumns = Array.from({ length: 254 }, (_unused, index) => ({
      columnId: `d${String(index)}`,
      primitive: 'string',
      role: index === 0 ? 'key' : 'output',
    }));
    const decisionRowOutput = Object.fromEntries(
      decisionColumns.slice(1).map((column) => [column.columnId, 'x']),
    );
    const legalDecision = {
      tableId: 't_wide_decision',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'decision_table',
      hitPolicy: 'UNIQUE',
      columns: decisionColumns,
      rows: [{ rowId: 'r0', key: ['k0'], outcome: 'PASS', output: decisionRowOutput }],
    };
    expect(
      compiled(compileDataset({ format: 'json', text: JSON.stringify(legalDecision) })).columns,
    ).toHaveLength(254);
    expect(
      refusal(
        compileDataset({
          format: 'json',
          text: JSON.stringify({
            ...legalDecision,
            columns: [
              ...decisionColumns,
              { columnId: 'd254', primitive: 'string', role: 'output' },
            ],
          }),
        }),
      ),
    ).toEqual([
      expect.objectContaining({
        code: 'DATASET_BOUNDS',
        path: '$.columns[254]',
        column: 'd254',
        detail: detailContaining('257 logical columns'),
      }),
    ]);
  });

  it('enforces the 64 KiB UTF-8 cell limit across JSON keys, outputs, and set entries', () => {
    const atLimit = 'a'.repeat(64 * 1024);
    const overLimit = `${atLimit}a`;
    const lookupAtLimit = {
      tableId: 't_cell_json',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'k', primitive: 'string', role: 'key' },
        { columnId: 'note', primitive: 'string', role: 'output' },
      ],
      rows: [{ rowId: 'r0', key: [atLimit], output: { note: atLimit } }],
    };
    expect(
      compiled(compileDataset({ format: 'json', text: JSON.stringify(lookupAtLimit) })).rows,
    ).toHaveLength(1);

    expect(
      refusal(
        compileDataset({
          format: 'json',
          text: JSON.stringify({
            ...lookupAtLimit,
            rows: [{ rowId: 'r0', key: [overLimit], output: { note: 'ok' } }],
          }),
        }),
      ),
    ).toEqual([
      expect.objectContaining({
        code: 'DATASET_BOUNDS',
        path: '$.rows[0].key[0]',
        row: 1,
        column: 'k',
        detail: detailContaining('65536-byte limit'),
      }),
    ]);

    expect(
      refusal(
        compileDataset({
          format: 'json',
          text: JSON.stringify({
            ...lookupAtLimit,
            rows: [{ rowId: 'r0', key: ['ok'], output: { note: overLimit } }],
          }),
        }),
      ),
    ).toEqual([
      expect.objectContaining({
        code: 'DATASET_BOUNDS',
        path: '$.rows[0].output.note',
        row: 1,
        column: 'note',
        detail: detailContaining('65536-byte limit'),
      }),
    ]);

    // Multi-byte UTF-8 characters (3 bytes each) exceed 64 KiB even when JS string length < 64 KiB.
    const multiByteOver = '\u2603'.repeat(21_846); // 21,846 * 3 = 65,538 bytes > 65,536
    expect(
      refusal(
        compileDataset({
          format: 'json',
          text: JSON.stringify({
            tableId: 't_utf8_set',
            tableVersion: 1,
            binding: 'behavior',
            kind: 'set',
            values: [multiByteOver],
          }),
        }),
      ),
    ).toEqual([
      expect.objectContaining({
        code: 'DATASET_BOUNDS',
        path: '$.values[0]',
        detail: detailContaining('65536-byte cell limit'),
      }),
    ]);
  });

  it('preserves raw column and path while bounding over-long astral labels in DATASET_BOUNDS details', () => {
    const keyPrefix = `${'m'.repeat(63)}\u{1F600}`;
    const longKeyColumnId = `${keyPrefix}${'y'.repeat(200)}`;
    const outPrefix = `${'k'.repeat(63)}\u{1F600}`;
    const longOutputKey = `${outPrefix}${'z'.repeat(200)}`;
    const overLimit = 'c'.repeat(65_540);
    const diagnostics = refusal(
      compileDataset({
        format: 'json',
        text: JSON.stringify({
          tableId: 't_bounds_astral',
          tableVersion: 1,
          binding: 'behavior',
          kind: 'lookup',
          hitPolicy: 'UNIQUE',
          columns: [
            { columnId: longKeyColumnId, primitive: 'string', role: 'key' },
            { columnId: 'o', primitive: 'string', role: 'output' },
          ],
          rows: [
            {
              rowId: 'r0',
              key: [overLimit],
              output: { [longOutputKey]: overLimit },
            },
          ],
        }),
      }),
    );
    expect(diagnostics).toEqual([
      {
        code: 'DATASET_BOUNDS',
        path: '$.rows[0].key[0]',
        row: 1,
        column: longKeyColumnId,
        detail: `row 1, column \`${keyPrefix}...\`: the cell exceeds the 65536-byte limit`,
      },
      {
        code: 'DATASET_BOUNDS',
        path: `$.rows[0].output.${longOutputKey}`,
        row: 1,
        column: longOutputKey,
        detail: `row 1, column \`${outPrefix}...\`: the cell exceeds the 65536-byte limit`,
      },
    ]);
  });

  it.each([
    {
      name: '63 ASCII code points',
      label: `a${'b'.repeat(62)}`,
      expectedLabel: `a${'b'.repeat(62)}`,
    },
    {
      name: '64 ASCII code points (longest legal columnId)',
      label: `a${'b'.repeat(63)}`,
      expectedLabel: `a${'b'.repeat(63)}`,
    },
    {
      name: '64 code points ending in an astral scalar',
      label: `${'a'.repeat(63)}\u{1F600}`,
      expectedLabel: `${'a'.repeat(63)}\u{1F600}`,
    },
    {
      name: '65 ASCII code points',
      label: `a${'b'.repeat(64)}`,
      expectedLabel: `a${'b'.repeat(63)}...`,
    },
    {
      name: '65 code points with an astral scalar at code point 64',
      label: `${'a'.repeat(63)}\u{1F600}z`,
      expectedLabel: `${'a'.repeat(63)}\u{1F600}...`,
    },
  ])(
    'applies the 64-code-point label ceiling on the boundary for $name',
    ({ label, expectedLabel }) => {
      const overLimit = 'c'.repeat(65_540);
      const diagnostics = refusal(
        compileDataset({
          format: 'json',
          text: JSON.stringify({
            tableId: 't_bounds_boundary',
            tableVersion: 1,
            binding: 'behavior',
            kind: 'lookup',
            hitPolicy: 'UNIQUE',
            columns: [
              { columnId: label, primitive: 'string', role: 'key' },
              { columnId: 'o', primitive: 'string', role: 'output' },
            ],
            rows: [
              {
                rowId: 'r0',
                key: [overLimit],
                output: { [label]: overLimit },
              },
            ],
          }),
        }),
      );
      expect(diagnostics).toEqual([
        {
          code: 'DATASET_BOUNDS',
          path: '$.rows[0].key[0]',
          row: 1,
          column: label,
          detail: `row 1, column \`${expectedLabel}\`: the cell exceeds the 65536-byte limit`,
        },
        {
          code: 'DATASET_BOUNDS',
          path: `$.rows[0].output.${label}`,
          row: 1,
          column: label,
          detail: `row 1, column \`${expectedLabel}\`: the cell exceeds the 65536-byte limit`,
        },
      ]);
    },
  );
});

describe('CSV declaration boundary', () => {
  /** A declaration as authored JSON spells it, with one member optionally replaced. */
  function authored(patch: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      tableId: 't_prices',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'region', primitive: 'string', role: 'key' },
        { columnId: 'band', primitive: 'string', role: 'output' },
      ],
      ...patch,
    };
  }

  it('narrows a declaration the CSV front-end can compile', () => {
    const narrowed = narrowCsvDatasetDeclaration(authored());
    expect(narrowed).toEqual({ ok: true, declaration: authored() });
  });

  it('hands on a member it does not own, so the closed metaschema can refuse it', () => {
    // This guard is the boundary the front-end assumes, not a second metaschema: rebuilding
    // the object would drop an undeclared member before the walk that owns closure sees it.
    const narrowed = narrowCsvDatasetDeclaration(authored({ surprise: true }));
    expect(narrowed.ok).toBe(true);
  });

  it.each([
    ['tableId', { tableId: 1 }, '$.tableId'],
    ['tableVersion', { tableVersion: '1' }, '$.tableVersion'],
    ['binding', { binding: 'clock' }, '$.binding'],
    ['kind', { kind: 'set' }, '$.kind'],
    ['hitPolicy', { hitPolicy: 'LAST' }, '$.hitPolicy'],
    ['collectLimit', { collectLimit: '10' }, '$.collectLimit'],
    ['effectiveFrom', { effectiveFrom: 20_260_101 }, '$.effectiveFrom'],
    ['effectiveTo', { effectiveTo: null }, '$.effectiveTo'],
    ['columns', { columns: 'region' }, '$.columns'],
    ['a column entry', { columns: ['region'] }, '$.columns[0]'],
    ['columnId', { columns: [{ primitive: 'string', role: 'key' }] }, '$.columns[0].columnId'],
    [
      'primitive',
      { columns: [{ columnId: 'region', primitive: 'record', role: 'key' }] },
      '$.columns[0].primitive',
    ],
    [
      'role',
      { columns: [{ columnId: 'region', primitive: 'string', role: 'both' }] },
      '$.columns[0].role',
    ],
  ] as const)('names %s at its path', (_member, patch, path) => {
    const narrowed = narrowCsvDatasetDeclaration(authored(patch));
    expect(narrowed.ok).toBe(false);
    if (narrowed.ok) return;
    expect(narrowed.path).toBe(path);
    expect(narrowed.detail).not.toBe('');
  });

  it('names the root when the declaration is not an object', () => {
    expect(narrowCsvDatasetDeclaration([])).toEqual({
      ok: false,
      path: '$',
      detail: 'a declaration is a JSON object',
    });
  });
});

describe('dataset installation', () => {
  const later = JSON.stringify({
    ...JSON.parse(priceJson),
    tableVersion: 4,
    effectiveFrom: '2026-07-01',
    effectiveTo: '2027-01-01',
  });

  it('accepts adjacent versions of one data table as one installation', () => {
    const result = compileDatasetInstallation([
      { format: 'json', text: priceJson },
      { format: 'json', text: later },
    ]);
    expect(
      result.ok ? result.datasets.map((dataset) => dataset.document.tableVersion) : [],
    ).toEqual([3, 4]);
  });

  it('refuses versions whose effective windows overlap', () => {
    const overlapping = JSON.stringify({ ...JSON.parse(later), effectiveFrom: '2026-06-01' });
    const result = compileDatasetInstallation([
      { format: 'json', text: priceJson },
      { format: 'json', text: overlapping },
    ]);
    expect(result.ok ? [] : result.diagnostics).toEqual([
      {
        code: 'OVERLAPPING_WINDOW',
        path: '$.t_price',
        detail: 'table t_price versions 3 and 4 have overlapping effective windows',
      },
    ]);
  });

  it('refuses a repeated version number', () => {
    const result = compileDatasetInstallation([
      { format: 'json', text: priceJson },
      { format: 'json', text: priceJson },
    ]);
    expect(result.ok ? [] : result.diagnostics).toEqual([
      {
        code: 'DATASET_INVALID',
        path: '$.t_price',
        detail: 'table t_price version 3 is declared twice',
      },
    ]);
  });

  it('refuses versions that disagree about what kind of table this is', () => {
    const turned = JSON.stringify({
      ...JSON.parse(later),
      kind: 'decision_table',
      rows: [
        {
          rowId: 'row_north_1',
          key: ['north', 1],
          outcome: 'PASS',
          output: { price: { minor: '1100', currency: 'AUD', scale: 2 } },
        },
      ],
    });
    const result = compileDatasetInstallation([
      { format: 'json', text: priceJson },
      { format: 'json', text: turned },
    ]);
    expect(result.ok ? [] : result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'DATASET_INVALID',
        path: '$.t_price',
        detail: expect.stringContaining('more than one kind') as unknown as string,
      }),
    ]);
  });

  it('refuses a later window that carries an earlier version number', () => {
    // the number increases with each publication, so a window that starts
    // later cannot carry a lower version.
    const backwards = JSON.stringify({ ...JSON.parse(later), tableVersion: 2 });
    const result = compileDatasetInstallation([
      { format: 'json', text: priceJson },
      { format: 'json', text: backwards },
    ]);
    expect(result.ok ? [] : result.diagnostics).toEqual([
      expect.objectContaining({ code: 'DATASET_INVALID', path: '$.t_price' }),
    ]);
  });

  it('reports every document that fails on its own', () => {
    const result = compileDatasetInstallation([
      { format: 'json', text: '{"tableId":"t_a"}' },
      { format: 'json', text: '{"tableId":"t_b"}' },
    ]);
    expect(result.ok ? [] : result.diagnostics.length).toBeGreaterThan(1);
  });
});

describe('dataset diff', () => {
  const previous = compiled(compileDataset({ format: 'json', text: priceJson }));
  const next = compiled(
    compileDataset({
      format: 'json',
      text: withPrice({
        columns: [
          { columnId: 'region', primitive: 'string', role: 'key' },
          { columnId: 'band', primitive: 'integer', role: 'output' },
          { columnId: 'price', primitive: 'money', role: 'output' },
        ],
        rows: [
          {
            rowId: 'row_north_1',
            key: ['north'],
            output: {
              band: 1,
              price: { minor: '1200', currency: 'AUD', scale: 2 },
            },
          },
          {
            rowId: 'row_east_3',
            key: ['east'],
            output: { band: 3, price: { minor: '700', currency: 'AUD', scale: 2 } },
          },
        ],
      }),
    }),
  );

  it('summarizes changed, added and removed rows and columns without positions', () => {
    const result = diffDatasets(previous, next);
    if (result.kind !== 'diff') throw new Error('expected a diff');
    expect(result.diff).toMatchObject({
      tableId: 't_price',
      fromVersion: 3,
      toVersion: 3,
      addedRows: ['row_east_3'],
      removedRows: ['row_south_2'],
      changedRows: ['row_north_1'],
      addedColumns: [],
      removedColumns: [],
      changedColumns: ['band'],
      hitPolicyChanged: false,
      windowChanged: false,
    });
  });

  it('summarizes a change to a set table membership', () => {
    const before = compiled(
      compileDataset({
        format: 'json',
        text: JSON.stringify({
          tableId: 't_codes',
          tableVersion: 1,
          binding: 'behavior',
          kind: 'set',
          values: ['alpha', 'beta'],
        }),
      }),
    );
    const after = compiled(
      compileDataset({
        format: 'json',
        text: JSON.stringify({
          tableId: 't_codes',
          tableVersion: 2,
          binding: 'behavior',
          kind: 'set',
          values: ['beta', 'gamma'],
        }),
      }),
    );
    const result = diffDatasets(before, after);
    expect(result.kind === 'diff' ? result.diff : undefined).toMatchObject({
      addedValues: ['"gamma"'],
      removedValues: ['"alpha"'],
    });
  });

  it('orders a set value by code point when an astral character meets a BMP scalar', () => {
    // `U+1F600` is stored as a surrogate pair whose first code unit is `U+D83D`, so UTF-16 order
    // puts it before `U+FFFD`; code-point order, the one `CANON-1.1.8` requires, puts it after.
    // The canonical texts keep their surrounding quotes, so the divergence survives them.
    const astral = '\u{1F600}';
    const replacement = '\uFFFD';
    expect(astral < replacement).toBe(true);
    expect(compareCodePoints(astral, replacement)).toBe(1);

    const setTable = (tableVersion: number, values: readonly string[]): LookupTableDocument =>
      compiled(
        compileDataset({
          format: 'json',
          text: JSON.stringify({
            tableId: 't_astral',
            tableVersion,
            binding: 'behavior',
            kind: 'set',
            values,
          }),
        }),
      );
    const before = setTable(1, ['A']);
    const after = setTable(2, ['A', astral, replacement]);

    const result = diffDatasets(before, after);
    if (result.kind !== 'diff') throw new Error('expected a diff');
    expect(result.diff.addedValues).toEqual([JSON.stringify(replacement), JSON.stringify(astral)]);
    // Reproducible: the same pair twice, and the reverse pair, state the same order.
    expect(diffDatasets(before, after)).toEqual(result);
    const reversed = diffDatasets(after, before);
    expect(reversed.kind === 'diff' ? reversed.diff.removedValues : undefined).toEqual(
      result.diff.addedValues,
    );
    expect(reversed.kind === 'diff' ? reversed.diff.addedValues : undefined).toEqual([]);
  });

  it('reports a collect limit change, which caps a real result', () => {
    const collect = (tableVersion: number, collectLimit: number): LookupTableDocument => ({
      tableId: 't_bands',
      tableVersion,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'COLLECT',
      collectLimit,
      columns: [
        { columnId: 'band', primitive: 'string', role: 'key' },
        { columnId: 'score', primitive: 'integer', role: 'output' },
      ],
      rows: [{ rowId: 'row_a', key: ['A'], output: { score: 1 } }],
    });
    const result = diffDatasets(collect(1, 10), collect(2, 500));
    expect(result.kind === 'diff' ? result.diff : undefined).toMatchObject({
      collectLimitChanged: true,
      hitPolicyChanged: false,
      windowChanged: false,
      addedRows: [],
      removedRows: [],
      changedRows: [],
    });
  });

  it('reports a changed table kind, which an empty table changes alone', () => {
    const table = (kind: LookupTableDocument['kind']): LookupTableDocument => ({
      tableId: 't_kinds',
      tableVersion: 1,
      binding: 'behavior',
      kind,
      hitPolicy: 'FIRST',
      columns: [
        { columnId: 'band', primitive: 'string', role: 'key' },
        { columnId: 'score', primitive: 'integer', role: 'output' },
      ],
      rows: [],
    });
    const result = diffDatasets(table('lookup'), table('decision_table'));
    expect(result.kind === 'diff' ? result.diff : undefined).toMatchObject({
      kindChanged: true,
      hitPolicyChanged: false,
      collectLimitChanged: false,
      windowChanged: false,
      addedColumns: [],
      removedColumns: [],
      addedRows: [],
      removedRows: [],
      changedRows: [],
    });
  });

  it('reports an unchanged collect limit as unchanged', () => {
    const result = diffDatasets(previous, next);
    expect(result.kind === 'diff' ? result.diff.collectLimitChanged : undefined).toBe(false);
  });

  it('refuses to compare two different tables', () => {
    const other = compiled(
      compileDataset({
        format: 'json',
        text: JSON.stringify({
          tableId: 't_other',
          tableVersion: 1,
          binding: 'behavior',
          kind: 'set',
          values: ['a'],
        }),
      }),
    );
    const result = diffDatasets(previous, other);
    expect(result.kind === 'refused' ? result.diagnostics[0]?.code : undefined).toBe(
      'DATASET_INVALID',
    );
  });
});

describe('the dataset pin a document states', () => {
  /** One compiled declaration of the `t_codes` set table, at `tableVersion`. */
  function codesAt(tableVersion: number): CompiledDatasetDeclaration {
    const compiled = compileDataset({
      format: 'json',
      text: JSON.stringify({
        tableId: 't_codes',
        tableVersion,
        binding: 'behavior',
        kind: 'set',
        values: ['A', 'B'],
      }),
    });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    return compiled.dataset.declaration;
  }

  /** A one-rule document that reads `t_codes`, pinned to `tableVersion`. */
  function pinnedDocument(tableVersion: number): Record<string, unknown> {
    return {
      schemaId: 'dataset_pin',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [{ fieldId: 'f_code', primitive: 'string', control: 'text' }],
      datasets: [{ tableId: 't_codes', tableVersion }],
      messages: { 'validate.code': { en: 'Not an accepted code.' } },
      rules: [
        {
          ruleId: 'r_code',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_code',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.code',
          expr: 'in_set(t_codes, f_code)',
        },
      ],
    };
  }

  it('accepts the declaration for the version the document pins, and pins it in the artifact', () => {
    const result = compile(JSON.stringify(pinnedDocument(1)), { datasets: [codesAt(1)] });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The pin states the version *and* the bytes: `sha256` is the restricted-JCS digest the
    // declaration was compiled with, so a same-version republished table is not admitted later.
    expect(result.schema.datasets).toEqual([
      { tableId: 't_codes', tableVersion: 1, sha256: codesAt(1).sha256 },
    ]);
  });

  it('refuses another version at the rule that reads the table, naming both versions', () => {
    const result = compile(JSON.stringify(pinnedDocument(1)), { datasets: [codesAt(2)] });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    const diagnostic = result.diagnostics.find(
      (entry) => entry.code === 'DATASET_DECLARATION_MISSING',
    );
    expect(diagnostic?.path).toBe('$.rules[0].expr');
    expect(diagnostic?.detail).toContain('`t_codes`');
    expect(diagnostic?.detail).toContain('pins to version 1');
    expect(diagnostic?.detail).toContain('states version 2');
  });

  it('leaves a supplied table the document does not pin unaffected', () => {
    const other = compileDataset({
      format: 'json',
      text: JSON.stringify({
        tableId: 't_other',
        tableVersion: 9,
        binding: 'behavior',
        kind: 'set',
        values: ['X'],
      }),
    });
    if (!other.ok) throw new Error(JSON.stringify(other.diagnostics));

    const result = compile(JSON.stringify(pinnedDocument(1)), {
      datasets: [codesAt(1), other.dataset.declaration],
    });

    expect(result.ok).toBe(true);
  });

  /** One compiled declaration of the `t_private` set, a table only a server rule reads. */
  function privateAt(): CompiledDatasetDeclaration {
    const compiled = compileDataset({
      format: 'json',
      text: JSON.stringify({
        tableId: 't_private',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values: ['INTERNAL'],
      }),
    });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    return compiled.dataset.declaration;
  }

  /** One document whose client rule reads `t_codes` and whose server rule reads `t_private`. */
  function tieredDocument(): Record<string, unknown> {
    const document = pinnedDocument(1);
    return {
      ...document,
      datasets: [
        { tableId: 't_codes', tableVersion: 1 },
        { tableId: 't_private', tableVersion: 1 },
      ],
      rules: [
        ...(document['rules'] as readonly unknown[]),
        {
          ruleId: 'r_private',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_code',
          severity: 'block',
          evaluateOn: 'server',
          messageKey: 'validate.code',
          expr: 'in_set(t_private, f_code)',
        },
      ],
    };
  }

  it('pins only the tables a client artifact’s own rules can read', () => {
    const result = compile(JSON.stringify(tieredDocument()), {
      target: 'client',
      datasets: [codesAt(1), privateAt()],
    });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    // The server rule became a deferred stub, so `t_private` is unreachable on the device: the
    // client artifact must not tell it to carry bytes no evaluation can use.
    expect(result.schema.target).toBe('client');
    expect(result.schema.datasets).toEqual([
      { tableId: 't_codes', tableVersion: 1, sha256: codesAt(1).sha256 },
    ]);
  });

  it('keeps every declared pin on a server artifact, where every rule runs', () => {
    const result = compile(JSON.stringify(tieredDocument()), {
      datasets: [codesAt(1), privateAt()],
    });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(result.schema.datasets).toEqual([
      { tableId: 't_codes', tableVersion: 1, sha256: codesAt(1).sha256 },
      { tableId: 't_private', tableVersion: 1, sha256: privateAt().sha256 },
    ]);
  });

  it('pins a suggestion’s table on the server and drops it with the client stub', () => {
    const document = {
      schemaId: 'dataset_suggestion_pin',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        { fieldId: 'f_allowed', primitive: 'boolean', control: 'checkbox' },
      ],
      datasets: [{ tableId: 't_codes', tableVersion: 1 }],
      messages: {
        'validate.code': { en: 'Not an accepted code.' },
        'validate.alternative': { en: 'Use an accepted code.' },
      },
      rules: [
        {
          ruleId: 'r_code',
          kind: 'validate',
          scope: 'record',
          severity: 'block',
          evaluateOn: 'server',
          messageKey: 'validate.code',
          expr: 'true',
          suggests: [
            {
              labelKey: 'validate.alternative',
              operations: [
                {
                  kind: 'value',
                  ref: { fieldId: 'f_allowed' },
                  value: 'in_set(t_codes, f_code)',
                },
              ],
            },
          ],
        },
      ],
    };
    const server = compile(JSON.stringify(document), { datasets: [codesAt(1)] });
    if (!server.ok) throw new Error(JSON.stringify(server.diagnostics));
    expect(server.schema.datasets).toEqual([
      { tableId: 't_codes', tableVersion: 1, sha256: codesAt(1).sha256 },
    ]);

    const client = compile(JSON.stringify(document), {
      target: 'client',
      datasets: [codesAt(1)],
    });
    if (!client.ok) throw new Error(JSON.stringify(client.diagnostics));
    expect(client.schema.datasets).toBeUndefined();
  });

  it('pins a table an array’s `rowsFrom` count reads', () => {
    // A count is not a rule, so the rule walk alone would drop this pin. The artifact would then
    // name a table it never declares, which its own submission door refuses.
    const document = {
      schemaId: 'dataset_rowsfrom_pin',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        { fieldId: 'f_code', primitive: 'string', control: 'text' },
        {
          fieldId: 'f_rows',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_row_key' },
          fields: [{ fieldId: 'f_row_key', primitive: 'string', control: 'text' }],
          rowsFrom: 'if(in_set(t_codes, f_code), 1, 0)',
        },
      ],
      datasets: [{ tableId: 't_codes', tableVersion: 1 }],
      messages: { 'validate.code': { en: 'Not an accepted code.' } },
      rules: [],
    };
    const result = compile(JSON.stringify(document), { datasets: [codesAt(1)] });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(result.schema.datasets).toEqual([
      { tableId: 't_codes', tableVersion: 1, sha256: codesAt(1).sha256 },
    ]);
  });

  it('does not pin a table no rule in the artifact reads', () => {
    // A declared table a rule never names cannot affect a decision, so pinning it would ask a
    // host to carry bytes no evaluation can use. The pin is a reachability statement, not a copy
    // of the document's declaration list.
    const document = pinnedDocument(1);
    document['datasets'] = [
      ...(document['datasets'] as readonly unknown[]),
      { tableId: 't_unread', tableVersion: 1 },
    ];
    const result = compile(JSON.stringify(document), { datasets: [codesAt(1)] });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(result.schema.datasets).toEqual([
      { tableId: 't_codes', tableVersion: 1, sha256: codesAt(1).sha256 },
    ]);
  });
});

describe('expression checks against compiled tables', () => {
  const declarations = {
    fields: [
      { fieldId: 'f_region', primitive: 'string' as const },
      { fieldId: 'f_band', primitive: 'integer' as const },
      { fieldId: 'f_record_date', primitive: 'date' as const },
      {
        fieldId: 'f_inputs',
        primitive: 'record' as const,
        fields: [
          { fieldId: 'kind', primitive: 'string' as const },
          { fieldId: 'points', primitive: 'decimal' as const },
        ],
      },
      {
        fieldId: 'f_inputs_typo',
        primitive: 'record' as const,
        fields: [{ fieldId: 'knd', primitive: 'string' as const }],
      },
      {
        fieldId: 'f_items',
        primitive: 'array' as const,
        fields: [{ fieldId: 'f_kind', primitive: 'string' as const }],
      },
    ],
    datasets: [
      datasetOf(priceJson),
      datasetOf(
        JSON.stringify({
          tableId: 't_score',
          tableVersion: 1,
          binding: 'behavior',
          kind: 'decision_table',
          hitPolicy: 'COLLECT',
          collectLimit: 100,
          columns: [
            { columnId: 'kind', primitive: 'string', role: 'key' },
            { columnId: 'points', primitive: 'decimal', role: 'output' },
          ],
          rows: [{ rowId: 'row_a', key: ['a'], outcome: 'PASS', output: { points: '1' } }],
        }),
      ),
      datasetOf(
        JSON.stringify({
          tableId: 't_band',
          tableVersion: 1,
          binding: 'behavior',
          kind: 'decision_table',
          hitPolicy: 'UNIQUE',
          columns: [
            { columnId: 'region', primitive: 'string', role: 'key' },
            { columnId: 'band', primitive: 'integer', role: 'key' },
            { columnId: 'ceiling', primitive: 'money', role: 'output' },
          ],
          rows: [
            {
              rowId: 'row_north_1',
              key: ['north', 1],
              outcome: 'PASS',
              output: { ceiling: { minor: '100000', currency: 'AUD', scale: 2 } },
            },
          ],
        }),
      ),
    ],
  };

  it('resolves lookup output members so a collected decision can be aggregated', () => {
    const result = compileExpr('sum(r in decide_keys(t_score, ["a"]): r.points)', declarations);
    expect(result.ok).toBe(true);
  });

  it('accepts a composite key whose columns differ in type, as lookup already does', () => {
    // A key vector is one value per key column, so its members never share one type. The
    // decision-table spelling reads the same vector as `lookup`, and both are checked
    // column by column against the declared key columns.
    const decided = compileExpr('decide_keys(t_band, [f_region, f_band])', declarations);
    expect(decided.ok ? [] : decided.diagnostics).toEqual([]);
    const looked = compileExpr('lookup(t_price, [f_region, f_band], f_record_date)', declarations);
    expect(looked.ok ? [] : looked.diagnostics).toEqual([]);
  });

  it('refuses a table the artifact does not declare, with a suggestion', () => {
    const result = compileExpr('in_set(t_prices, f_region)', declarations);
    expect(result.ok ? [] : result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'TABLE_NOT_DECLARED',
        suggestions: ['t_price'],
      }),
    ]);
    expect(result.ok ? '' : result.diagnostics[0]?.detail).toContain(
      'declare it in `datasets`, or correct the table id',
    );
  });

  it('refuses a table of the wrong kind', () => {
    const result = compileExpr('in_set(t_price, f_region)', declarations);
    expect(result.ok ? [] : result.diagnostics[0]).toMatchObject({
      code: 'TYPE_MISMATCH',
      detail: detailContaining('requires a set table'),
    });
  });

  it('refuses a missing as-of date on a data table and a supplied one on a behavior table', () => {
    // The refusal states the action — supply or remove the date — rather than the catalogue's
    // former "requires / forbids" voice, so a terminal line tells the author what to change.
    const missing = compileExpr('lookup(t_price, [f_region, f_band])', declarations);
    expect(missing.ok ? [] : missing.diagnostics[0]?.detail).toContain(
      'supply the as-of record date',
    );
    const supplied = compileExpr(
      'lookup(t_price, [f_region, f_band], f_record_date)',
      declarations,
    );
    expect(supplied.ok).toBe(true);
    const forbidden = compileExpr('decide_keys(t_score, ["a"], f_record_date)', declarations);
    expect(forbidden.ok ? [] : forbidden.diagnostics[0]?.detail).toContain('remove the as-of date');
  });

  it('checks the key arity and each key column domain', () => {
    const arity = compileExpr('lookup(t_price, [f_region], f_record_date)', declarations);
    expect(arity.ok ? [] : arity.diagnostics[0]?.detail).toContain('takes 2 key values');
    const domain = compileExpr('lookup(t_price, [f_band, f_region], f_record_date)', declarations);
    expect(domain.ok ? [] : domain.diagnostics[0]?.detail).toContain(
      'key column `region` of `t_price` is a string, not integer',
    );
  });

  it('refuses a key list of records, which can never equal a key entry', () => {
    const result = compileExpr('lookup(t_price, f_items)', declarations);
    expect(result.ok ? [] : result.diagnostics[0]?.detail).toContain('key values are scalars');
  });
});

/** The declared shape of one JSON dataset document, as the checker receives it. */
function datasetOf(text: string) {
  const result = compileDataset({ format: 'json', text });
  if (!result.ok) {
    throw new Error(`expected the dataset to compile: ${result.diagnostics[0]?.detail}`);
  }
  return result.dataset.declaration;
}

/**
 * A quantity column is part of the dataset scalar set (`dataset.v1.json` `$defs/scalar`), so
 * the set test, the key vector and the metaschema must all read it the same way (F5).
 */
describe('a quantity dataset column', () => {
  const quantityField = {
    fieldId: 'f_q',
    primitive: 'quantity',
    units: ['kg'],
    scale: 2,
    control: 'quantity',
  } as const;

  const quantityTable = JSON.stringify({
    tableId: 't_q',
    tableVersion: 1,
    binding: 'behavior',
    kind: 'lookup',
    hitPolicy: 'UNIQUE',
    columns: [
      { columnId: 'k', primitive: 'quantity', role: 'key', units: ['kg'], scale: 2 },
      { columnId: 'o', primitive: 'string', role: 'output' },
    ],
    rows: [{ rowId: 'row_kg', key: [{ value: '1.5', unit: 'kg' }], output: { o: 'match' } }],
  });

  it('compiles a set test against a quantity operand', () => {
    const result = compileExpr('in_set(t_qset, f_q)', {
      fields: [quantityField],
      datasets: [{ tableId: 't_qset', kind: 'set', binding: 'behavior' }],
    });
    expect(result.ok ? [] : result.diagnostics).toEqual([]);
  });

  it('accepts the declared unit domain and scale on a key column', () => {
    const declaration = datasetOf(quantityTable);
    expect(declaration.columns?.[0]).toMatchObject({ units: ['kg'], scale: 2 });
    const result = compileExpr('lookup(t_q, [f_q]).o', {
      fields: [quantityField],
      datasets: [declaration],
    });
    expect(result.ok ? [] : result.diagnostics).toEqual([]);
  });

  it('refuses a duplicate unit code in columns[].units with DATASET_INVALID', () => {
    const duplicateUnits = JSON.stringify({
      tableId: 't_q_dup_units',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'k', primitive: 'quantity', role: 'key', units: ['kg', 'lb', 'kg'], scale: 2 },
        { columnId: 'o', primitive: 'string', role: 'output' },
      ],
      rows: [{ rowId: 'row_kg', key: [{ value: '1.5', unit: 'kg' }], output: { o: 'match' } }],
    });
    const diagnostics = refusal(compileDataset({ format: 'json', text: duplicateUnits }));
    expect(diagnostics).toEqual([
      {
        code: 'DATASET_INVALID',
        path: '$.columns[0].units',
        column: 'k',
        detail:
          'uniqueItems: column `k` declares duplicate unit code `kg`; list each unit code once',
      },
    ]);
  });

  it('reports metaschema and duplicate-unit diagnostics together in one pass', () => {
    const combinedInvalid = JSON.stringify({
      tableId: 't_q_combined_invalid',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'k', primitive: 'quantity', role: 'key', units: ['kg', 'lb', 'kg'], scale: 7 },
        { columnId: 'o', primitive: 'string', role: 'output' },
      ],
      rows: [{ rowId: 'row_kg', key: [{ value: '1.5', unit: 'kg' }], output: { o: 'match' } }],
    });
    const diagnostics = refusal(compileDataset({ format: 'json', text: combinedInvalid }));
    expect(diagnostics).toEqual([
      {
        code: 'DATASET_INVALID',
        path: '$.columns[0].scale',
        detail: 'maximum: 7 is greater than 6.',
      },
      {
        code: 'DATASET_INVALID',
        path: '$.columns[0].units',
        column: 'k',
        detail:
          'uniqueItems: column `k` declares duplicate unit code `kg`; list each unit code once',
      },
    ]);
  });

  it('refuses duplicate unit codes and metaschema errors together on a CSV dataset declaration', () => {
    const declaration: CsvDatasetDeclaration = {
      tableId: 't_q_csv_dup_units',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'k', primitive: 'quantity', role: 'key', units: ['kg', 'lb', 'kg'], scale: 9 },
        { columnId: 'o', primitive: 'string', role: 'output' },
      ],
    };
    const csv = ['rowId,k,o', 'row_kg,"{""value"":""1.5"",""unit"":""kg""}",match'].join('\n');
    const diagnostics = refusal(compileDataset({ format: 'csv', text: csv, declaration }));
    expect(diagnostics).toEqual([
      {
        code: 'DATASET_INVALID',
        path: '$.columns[0].scale',
        detail: 'maximum: 9 is greater than 6.',
      },
      {
        code: 'DATASET_INVALID',
        path: '$.columns[0].units',
        column: 'k',
        detail:
          'uniqueItems: column `k` declares duplicate unit code `kg`; list each unit code once',
      },
    ]);
  });

  it('preserves raw columnId and truncates over-long astral labels on code-point boundaries', () => {
    const longColumnId = `${'a'.repeat(63)}\u{1F600}tail`;
    const longUnit = `${'u'.repeat(63)}\u{1F600}extra`;
    const overlongDocument = JSON.stringify({
      tableId: 't_q_astral_units',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        {
          columnId: longColumnId,
          primitive: 'quantity',
          role: 'key',
          units: [longUnit, longUnit],
          scale: 2,
        },
        { columnId: 'o', primitive: 'string', role: 'output' },
      ],
      rows: [],
    });
    const diagnostics = refusal(compileDataset({ format: 'json', text: overlongDocument }));
    const unitDiagnostic = diagnostics.find((entry) => entry.path === '$.columns[0].units');
    expect(unitDiagnostic).toEqual({
      code: 'DATASET_INVALID',
      path: '$.columns[0].units',
      column: longColumnId,
      detail: `uniqueItems: column \`${'a'.repeat(63)}\u{1F600}...\` declares duplicate unit code \`${'u'.repeat(63)}\u{1F600}...\`; list each unit code once`,
    });
    if (unitDiagnostic !== undefined) {
      expect(() => canonicalizeRestricted(unitDiagnostic.detail)).not.toThrow();
    }
  });

  it('falls back to 1-based column numbering and omits column when columnId is empty', () => {
    const emptyColumnId = JSON.stringify({
      tableId: 't_q_empty_col',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: '', primitive: 'quantity', role: 'key', units: ['kg', 'kg'], scale: 2 },
        { columnId: 'o', primitive: 'string', role: 'output' },
      ],
      rows: [],
    });
    const diagnostics = refusal(compileDataset({ format: 'json', text: emptyColumnId }));
    const unitDiagnostic = diagnostics.find((entry) => entry.path === '$.columns[0].units');
    expect(unitDiagnostic).toEqual({
      code: 'DATASET_INVALID',
      path: '$.columns[0].units',
      detail: 'uniqueItems: column 1 declares duplicate unit code `kg`; list each unit code once',
    });
    expect(unitDiagnostic?.column).toBeUndefined();
  });

  it('compiles a quantity column declaring 10,000 unique valid unit codes', () => {
    const units = Array.from({ length: 10_000 }, (_unused, index) => `u${String(index)}`);
    const largeUnits = JSON.stringify({
      tableId: 't_q_many_units',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'k', primitive: 'quantity', role: 'key', units, scale: 2 },
        { columnId: 'o', primitive: 'string', role: 'output' },
      ],
      rows: [{ rowId: 'row_u0', key: [{ value: '1.5', unit: 'u0' }], output: { o: 'match' } }],
    });
    const declaration = datasetOf(largeUnits);
    expect(declaration.columns?.[0]?.units).toHaveLength(10_000);
  });

  it('compiles a 5,000-unit quantity table referencing the last unit and refuses an undeclared unit at its cell path', () => {
    const units = Array.from({ length: 5_000 }, (_unused, index) => `u${String(index)}`);
    const columns = [
      { columnId: 'mass', primitive: 'quantity', role: 'key', units, scale: 2 },
      { columnId: 'o', primitive: 'string', role: 'output' },
    ];
    const validRows = Array.from({ length: 100 }, (_unused, index) => ({
      rowId: `row_${String(index)}`,
      key: [{ value: String(index), unit: 'u4999' }],
      output: { o: 'match' },
    }));
    const validText = JSON.stringify({
      tableId: 't_q_5k_units',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns,
      rows: validRows,
    });
    const document = compiled(compileDataset({ format: 'json', text: validText }));
    expect(document.rows).toHaveLength(100);
    expect(document.columns?.[0]?.units).toHaveLength(5_000);

    const invalidText = JSON.stringify({
      tableId: 't_q_5k_units',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns,
      rows: [
        { rowId: 'row_0', key: [{ value: '1', unit: 'u4999' }], output: { o: 'match' } },
        { rowId: 'row_1', key: [{ value: '2', unit: 'u_missing' }], output: { o: 'match' } },
      ],
    });
    expect(refusal(compileDataset({ format: 'json', text: invalidText }))).toContainEqual(
      expect.objectContaining({
        code: 'INVALID_CELL',
        path: '$.rows[1].key[0]',
        row: 2,
        column: 'mass',
        detail: detailContaining('quantity unit u_missing is not one of the declared units'),
      }),
    );
  });

  it('refuses a decimal quantity in a column that declares no scale, naming the column', () => {
    const undeclaredScale = JSON.stringify({
      tableId: 't_q',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns: [
        { columnId: 'k', primitive: 'quantity', role: 'key' },
        { columnId: 'o', primitive: 'string', role: 'output' },
      ],
      rows: [{ rowId: 'row_kg', key: [{ value: '1.5', unit: 'kg' }], output: { o: 'match' } }],
    });
    const diagnostics = refusal(compileDataset({ format: 'json', text: undeclaredScale }));
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'INVALID_CELL',
        column: 'k',
        detail: expect.stringContaining('fractional digits'),
      }),
    );
  });
});
