import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  canonicalHash,
  isLookupTableDocument,
  parseLookupTableDocument,
  toHostWireValue,
  toWireValue,
} from '@azx-pbc/axiom-runtime';
import {
  DATASET_LIMITS,
  MemoryLookupStore,
  createMemoryLookupStore,
  isLookupTableDocument as isLookupTableDocumentFromLookupDoor,
  parseLookupTableDocument as parseLookupTableDocumentFromLookupDoor,
} from '@azx-pbc/axiom-runtime/lookup';
import type {
  DatasetColumn,
  LookupRow,
  LookupTableDocument,
  LookupTableParseResult,
} from '@azx-pbc/axiom-runtime';

/**
 * The closed dataset reader a browser or Hermes host uses in place of the compiler. A client
 * hands it untrusted text and receives either the document the store can install or the member
 * to repair; nothing a document contains may escape as an exception.
 */

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..', '..');

function fixtureText(name: string): string {
  return readFileSync(path.join(repoRoot, 'spec/metaschema/fixtures', name), 'utf8');
}

/** The document a successful parse answered, failing the case when it refused. */
function parsed(result: LookupTableParseResult): LookupTableDocument {
  if (!result.ok) throw new Error(`expected the document to read, refused ${result.path}`);
  return result.document;
}

/** The valid table a refusal case states one change to, as the store's own contract. */
const priceTable: LookupTableDocument = {
  tableId: 't_price',
  tableVersion: 2,
  binding: 'data',
  kind: 'lookup',
  effectiveFrom: '2026-01-01',
  effectiveTo: '2027-01-01',
  columns: [
    { columnId: 'region', primitive: 'string', role: 'key' },
    { columnId: 'rate', primitive: 'decimal', role: 'output' },
  ],
  hitPolicy: 'UNIQUE',
  rows: [{ rowId: 'row_metro', key: ['metro'], output: { rate: '1.5' } }],
};

/** The same table as JSON-shaped members, which a refusal case below mutates. */
function lookupDocument(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...priceTable, ...overrides };
}

/** A valid data-bound decision table over the same columns, resolving under `COLLECT`. */
function decisionDocument(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return lookupDocument({
    tableId: 't_thresholds',
    kind: 'decision_table',
    hitPolicy: 'COLLECT',
    collectLimit: 50,
    rows: [{ rowId: 'row_metro', key: ['metro'], outcome: 'PASS', output: { rate: '1.5' } }],
    ...overrides,
  });
}

const row = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  rowId: 'row_metro',
  key: ['metro'],
  output: { rate: '1.5' },
  ...overrides,
});

describe('parseLookupTableDocument per shipped fixture', () => {
  it('reads the set fixture into a store that answers membership without a clock', () => {
    const text = fixtureText('dataset.set.json');
    const document = parsed(parseLookupTableDocument(text));

    // The reader must hand back the document the fixture states, so a pin computed over either
    // spelling is one digest.
    expect(document).toEqual(JSON.parse(text));
    expect(canonicalHash(document)).toBe(canonicalHash(JSON.parse(text)));

    const store = new MemoryLookupStore([document]);
    expect(store.contains('t_categories', 'ROUTINE')).toMatchObject({ outcome: 'MEMBER' });
    expect(store.contains('t_categories', 'UNKNOWN')).toMatchObject({ outcome: 'ABSENT' });
  });

  it('reads the lookup fixture into a store that resolves a composite key', () => {
    const document = parsed(parseLookupTableDocument(fixtureText('dataset.lookup.json')));
    const resolution = new MemoryLookupStore([document]).resolve(
      't_price_lookup',
      ['METRO', 'A'],
      '2026-06-01',
    );

    expect(resolution).toMatchObject({ outcome: 'HIT', hitPolicy: 'UNIQUE' });
    if (resolution.outcome !== 'HIT') return;
    expect(resolution.rows[0]?.output?.['unit_rate']).toEqual({
      minor: '1250',
      currency: 'AUD',
      scale: 2,
    });
    expect(resolution.table.tableVersion).toBe(2);
  });

  it('reads the decision fixture into a store that decides a key by column name', () => {
    const document = parsed(parseLookupTableDocument(fixtureText('dataset.decision.json')));
    const resolution = new MemoryLookupStore([document]).decide(
      't_thresholds',
      { region: 'METRO' },
      '2026-06-01',
    );

    expect(resolution).toMatchObject({ outcome: 'HIT', hitPolicy: 'COLLECT' });
    if (resolution.outcome !== 'HIT') return;
    expect(resolution.rows[0]?.outcome).toBe('PASS');
    expect(resolution.rows[0]?.output).toEqual({ points: 3, band: 'HIGH' });
  });

  it('reads a case-pinned FIRST decision table with a result-less row', () => {
    const document = parsed(
      parseLookupTableDocument(
        JSON.stringify(
          decisionDocument({
            binding: 'behavior',
            hitPolicy: 'FIRST',
            collectLimit: undefined,
            effectiveFrom: undefined,
            effectiveTo: undefined,
            rows: [
              { rowId: 'row_metro', key: ['metro'], outcome: 'FAIL' },
              { rowId: 'row_north', key: ['metro'], outcome: 'PASS', output: { rate: '2' } },
            ],
          }),
        ),
      ),
    );

    // A behavior table needs no clock, FIRST keeps duplicate keys in source order, and a FAIL
    // decision carries no output. The reader must admit all three rather than only the shipped
    // data-bound UNIQUE and COLLECT fixtures.
    expect(document.rows?.[0]?.output).toBeUndefined();
    const resolution = new MemoryLookupStore([document]).decide('t_thresholds', {
      region: 'metro',
    });
    expect(resolution).toMatchObject({ outcome: 'HIT', hitPolicy: 'FIRST' });
    if (resolution.outcome !== 'HIT') return;
    expect(resolution.rows).toHaveLength(1);
    // FAIL is a non-match, so FIRST answers from the next row rather than the first row present.
    expect(resolution.rows[0]).toMatchObject({
      rowId: 'row_north',
      outcome: 'PASS',
      output: { rate: '2' },
    });
  });
});

describe('the declared column domain reaches the cell reader', () => {
  it('reads a quantity column with a unit domain and scale into a store that resolves it', () => {
    // A quantity column's `units` and `scale` are declarations the cell reader enforces, not
    // metadata the reader only restates: the document below resolves only when the declared
    // domain reached `toHostWireValue`.
    const document = parsed(
      parseLookupTableDocument(
        JSON.stringify(
          lookupDocument({
            tableId: 't_weights',
            columns: [
              {
                columnId: 'mass',
                primitive: 'quantity',
                role: 'key',
                units: ['kg', 't'],
                scale: 3,
              },
              { columnId: 'rate', primitive: 'decimal', role: 'output' },
            ],
            rows: [row({ key: [{ value: '1.5', unit: 'kg' }], output: { rate: '1.5' } })],
          }),
        ),
      ),
    );

    const resolution = new MemoryLookupStore([document]).resolve(
      't_weights',
      [{ value: '1.5', unit: 'kg' }],
      '2026-06-01',
    );
    expect(resolution).toMatchObject({ outcome: 'HIT', hitPolicy: 'UNIQUE' });
  });

  it('indexes a frozen quantity unit domain once across repeated wire checks and skips caching mutable arrays', () => {
    const target = Object.freeze(Array.from({ length: 500 }, (_unused, index) => `u${index}`));
    let indexReads = 0;
    const units = new Proxy(target, {
      get(inner, key, receiver) {
        if (typeof key === 'string' && /^(?:0|[1-9][0-9]*)$/u.test(key)) {
          indexReads += 1;
        }
        return Reflect.get(inner, key, receiver);
      },
    });
    const declaration = { primitive: 'quantity', units, scale: 2 } as const;

    for (let index = 0; index < 200; index += 1) {
      expect(toHostWireValue({ value: '1.25', unit: 'u499' }, '$.q', declaration)).toEqual({
        value: '1.25',
        unit: 'u499',
      });
      expect(toWireValue({ value: '2.5', unit: 'u499' }, '$.q', declaration)).toEqual({
        value: '2.5',
        unit: 'u499',
      });
    }
    expect(() => toHostWireValue({ value: '1', unit: 'u_missing' }, '$.q', declaration)).toThrow(
      /quantity unit u_missing is not one of the declared units/,
    );
    expect(() => toWireValue({ value: '1', unit: 'u_missing' }, '$.q', declaration)).toThrow(
      /quantity unit u_missing is not one of the declared units/,
    );
    expect(indexReads).toBe(500);

    // An unfrozen caller array can mutate between checks, so it must not be cached.
    const mutableUnits = ['kg'];
    const mutableDeclaration = { primitive: 'quantity', units: mutableUnits, scale: 2 } as const;
    expect(toWireValue({ value: '1', unit: 'kg' }, '$.q', mutableDeclaration)).toEqual({
      value: '1',
      unit: 'kg',
    });
    expect(() => toHostWireValue({ value: '1', unit: 'lb' }, '$.q', mutableDeclaration)).toThrow(
      AxiomError,
    );
    mutableUnits.push('lb');
    expect(toHostWireValue({ value: '1', unit: 'lb' }, '$.q', mutableDeclaration)).toEqual({
      value: '1',
      unit: 'lb',
    });
    mutableUnits.shift();
    expect(() => toWireValue({ value: '1', unit: 'kg' }, '$.q', mutableDeclaration)).toThrow(
      AxiomError,
    );
  });

  it('reads and installs a 5,000-unit quantity table and refuses an undeclared unit at the cell path', () => {
    const units = Array.from({ length: 5_000 }, (_unused, index) => `u${index}`);
    const columns: DatasetColumn[] = [
      { columnId: 'mass', primitive: 'quantity', role: 'key', units, scale: 2 },
      { columnId: 'rate', primitive: 'decimal', role: 'output' },
    ];
    const validRows: LookupRow[] = Array.from({ length: 100 }, (_unused, index) => ({
      rowId: `r${index}`,
      key: [{ value: String(index), unit: 'u4999' }],
      output: { rate: '1.5' },
    }));
    const validTable: LookupTableDocument = {
      tableId: 't_many_units',
      tableVersion: 1,
      binding: 'behavior',
      kind: 'lookup',
      hitPolicy: 'UNIQUE',
      columns,
      rows: validRows,
    };

    const document = parsed(parseLookupTableDocument(JSON.stringify(validTable)));
    const installed = createMemoryLookupStore([document]);
    expect(installed.ok).toBe(true);
    if (!installed.ok) return;
    expect(installed.store.resolve('t_many_units', [{ value: '99', unit: 'u4999' }])).toMatchObject(
      {
        outcome: 'HIT',
        hitPolicy: 'UNIQUE',
        rows: [{ rowId: 'r99', output: { rate: '1.5' } }],
      },
    );

    const invalidTable: LookupTableDocument = {
      ...validTable,
      rows: [
        { rowId: 'r0', key: [{ value: '1', unit: 'u4999' }], output: { rate: '1.5' } },
        { rowId: 'r1', key: [{ value: '2', unit: 'u_missing' }], output: { rate: '2' } },
      ],
    };
    const parsedInvalid = parseLookupTableDocument(JSON.stringify(invalidTable));
    expect(parsedInvalid.ok).toBe(false);
    if (parsedInvalid.ok) return;
    expect(parsedInvalid.path).toBe('$.rows[1].key[0]');
    expect(parsedInvalid.reason).toMatch(
      /column mass: quantity unit u_missing is not one of the declared units/,
    );

    const storeInvalid = createMemoryLookupStore([invalidTable]);
    expect(storeInvalid.ok).toBe(false);
    if (storeInvalid.ok) return;
    expect(storeInvalid.refusal).toMatchObject({
      path: 't_many_units.rows[1].key[0]',
      tableIndex: 0,
      tableId: 't_many_units',
    });
    expect(storeInvalid.refusal.detail).toMatch(
      /column mass: quantity unit u_missing is not one of the declared units/,
    );
  });
});

describe('the two doors state one reader', () => {
  const doors = [
    { name: 'the root door', parse: parseLookupTableDocument, is: isLookupTableDocument },
    {
      name: 'the lookup door',
      parse: parseLookupTableDocumentFromLookupDoor,
      is: isLookupTableDocumentFromLookupDoor,
    },
  ] as const;

  it.each(doors)('reads a valid table and refuses a broken one through $name', ({ parse, is }) => {
    const document = lookupDocument();
    expect(parsed(parse(JSON.stringify(document)))).toEqual(document);
    expect(is(document)).toBe(true);

    const broken = { ...document, retired: true };
    expect(parse(JSON.stringify(broken))).toEqual({
      ok: false,
      path: '$.retired',
      reason: 'the document declares unknown member "retired"',
    });
    expect(is(broken)).toBe(false);
  });
});

describe('parseLookupTableDocument refusals', () => {
  it.each<{
    readonly name: string;
    readonly document: unknown;
    readonly path: string;
    readonly reason: RegExp;
  }>([
    {
      name: 'an unknown top-level member',
      document: lookupDocument({ retired: true }),
      path: '$.retired',
      reason: /declares unknown member "retired"/,
    },
    {
      name: 'an unknown row member',
      document: decisionDocument({ rows: [row({ outcome: 'PASS', note: 'draft' })] }),
      path: '$.rows[0].note',
      reason: /a row declares unknown member "note"/,
    },
    {
      name: 'a table id outside the identifier grammar',
      document: lookupDocument({ tableId: 't-price' }),
      path: '$.tableId',
      reason: /tableId must be a lower-case identifier/,
    },
    {
      name: 'a table version below one',
      document: lookupDocument({ tableVersion: 0 }),
      path: '$.tableVersion',
      reason: /tableVersion must be a whole number of at least 1/,
    },
    {
      name: 'a table version spelled as a fraction',
      document: lookupDocument({ tableVersion: 1.5 }),
      path: '$.tableVersion',
      reason: /not a canonical JSON integer/,
    },
    {
      name: 'a binding outside the clock vocabulary',
      document: lookupDocument({ binding: 'clock' }),
      path: '$.binding',
      reason: /binding must be "behavior" or "data"/,
    },
    {
      name: 'a kind outside the table vocabulary',
      document: lookupDocument({ kind: 'matrix' }),
      path: '$.kind',
      reason: /kind must be "set", "lookup" or "decision_table"/,
    },
    {
      name: 'a data table missing its upper bound',
      document: lookupDocument({ effectiveTo: undefined }),
      path: '$.effectiveTo',
      reason: /data-bound and must declare effectiveFrom and effectiveTo/,
    },
    {
      name: 'a behavior table declaring a range',
      document: lookupDocument({ binding: 'behavior', effectiveFrom: '2026-01-01' }),
      path: '$.effectiveFrom',
      reason: /behavior-bound and declares no effective range/,
    },
    {
      name: 'an empty effective window',
      document: lookupDocument({ effectiveFrom: '2026-01-01', effectiveTo: '2026-01-01' }),
      path: '$.effectiveTo',
      reason: /empty effective range/,
    },
    {
      name: 'a date the calendar does not have',
      document: lookupDocument({ effectiveFrom: '2026-02-30' }),
      path: '$.effectiveFrom',
      reason: /not a civil date/,
    },
    {
      name: 'a set declaring columns',
      document: {
        tableId: 't_codes',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values: ['alpha'],
        columns: [{ columnId: 'code', primitive: 'string', role: 'key' }],
      },
      path: '$.columns',
      reason: /is a set and cannot declare columns/,
    },
    {
      name: 'a set declaring no membership values',
      document: { tableId: 't_codes', tableVersion: 1, binding: 'behavior', kind: 'set' },
      path: '$.values',
      reason: /is a set and declares no membership values/,
    },
    {
      name: 'a set member that is a record',
      document: {
        tableId: 't_codes',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values: [{ code: 'alpha' }],
      },
      path: '$.values[0]',
      reason: /a set member must be a scalar value/,
    },
    {
      name: 'a lookup table declaring membership values',
      document: lookupDocument({ values: ['metro'] }),
      path: '$.values',
      reason: /is a lookup and cannot declare values/,
    },
    {
      name: 'a keyed table declaring no hit policy',
      document: lookupDocument({ hitPolicy: undefined }),
      path: '$.hitPolicy',
      reason: /declares no hitPolicy/,
    },
    {
      name: 'a hit policy outside the closed set',
      document: lookupDocument({ hitPolicy: 'ALL' }),
      path: '$.hitPolicy',
      reason: /hitPolicy must be "UNIQUE", "FIRST" or "COLLECT"/,
    },
    {
      name: 'a collect limit on a single-hit table',
      document: lookupDocument({ collectLimit: 5 }),
      path: '$.collectLimit',
      reason: /is UNIQUE and cannot declare collectLimit/,
    },
    {
      name: 'a COLLECT table declaring no collect limit',
      document: decisionDocument({ collectLimit: undefined }),
      path: '$.collectLimit',
      reason: /is COLLECT and declares no collectLimit of 1\.\.1000/,
    },
    {
      name: 'a collect limit above the bound',
      document: decisionDocument({ collectLimit: 1001 }),
      path: '$.collectLimit',
      reason: /is COLLECT and declares no collectLimit of 1\.\.1000/,
    },
    {
      name: 'a column primitive outside the scalar set',
      document: lookupDocument({
        columns: [{ columnId: 'region', primitive: 'float', role: 'key' }],
      }),
      path: '$.columns[0].primitive',
      reason:
        /primitive must be one of string, boolean, integer, decimal, money, quantity, date, instant/,
    },
    {
      name: 'a column role outside the two roles',
      document: lookupDocument({
        columns: [{ columnId: 'region', primitive: 'string', role: 'both' }],
      }),
      path: '$.columns[0].role',
      reason: /role must be "key" or "output"/,
    },
    {
      name: 'a unit domain on a column that is not a quantity',
      document: lookupDocument({
        columns: [
          { columnId: 'region', primitive: 'string', role: 'key', units: ['kg'] },
          { columnId: 'rate', primitive: 'decimal', role: 'output' },
        ],
      }),
      path: '$.columns[0].units',
      reason: /is a string column and declares no units/,
    },
    {
      name: 'a quantity column naming no unit',
      document: lookupDocument({
        columns: [
          { columnId: 'region', primitive: 'quantity', role: 'key', units: [] },
          { columnId: 'rate', primitive: 'decimal', role: 'output' },
        ],
        rows: [],
      }),
      path: '$.columns[0].units',
      reason: /units must name at least one unit code/,
    },
    {
      name: 'a quantity column scale beyond six places',
      document: lookupDocument({
        columns: [
          { columnId: 'region', primitive: 'quantity', role: 'key', scale: 7 },
          { columnId: 'rate', primitive: 'decimal', role: 'output' },
        ],
        rows: [],
      }),
      path: '$.columns[0].scale',
      reason: /scale must be a whole number 0\.\.6/,
    },
    {
      name: 'two columns sharing one id',
      document: lookupDocument({
        columns: [
          { columnId: 'region', primitive: 'string', role: 'key' },
          { columnId: 'region', primitive: 'string', role: 'key' },
          { columnId: 'rate', primitive: 'decimal', role: 'output' },
        ],
      }),
      path: '$.columns[1].columnId',
      reason: /declares column region twice/,
    },
    {
      name: 'a keyed table declaring no key column',
      document: lookupDocument({
        columns: [{ columnId: 'rate', primitive: 'decimal', role: 'output' }],
        rows: [],
      }),
      path: '$.columns',
      reason: /declares no key column/,
    },
    {
      name: 'a row carrying the wrong number of key values',
      document: lookupDocument({ rows: [row({ key: [] })] }),
      path: '$.rows[0].key',
      reason: /carries 0 key values for 1 key columns/,
    },
    {
      name: 'a quantity cell naming a unit outside the declared domain',
      document: lookupDocument({
        columns: [
          { columnId: 'mass', primitive: 'quantity', role: 'key', units: ['kg'] },
          { columnId: 'rate', primitive: 'decimal', role: 'output' },
        ],
        rows: [row({ key: [{ value: '1.5', unit: 't' }], output: { rate: '1.5' } })],
      }),
      path: '$.rows[0].key[0]',
      reason: /column mass: quantity unit t is not one of the declared units kg/,
    },
    {
      name: 'a null key cell',
      document: lookupDocument({ rows: [row({ key: [null] })] }),
      path: '$.rows[0].key[0]',
      reason: /a dataset cell must be a non-null scalar value/,
    },
    {
      name: 'a null output cell',
      document: lookupDocument({ rows: [row({ output: { rate: null } })] }),
      path: '$.rows[0].output.rate',
      reason: /a dataset cell must be a non-null scalar value/,
    },
    {
      name: 'a key value of another domain than its column',
      document: lookupDocument({
        rows: [row({ key: ['metro'], output: { rate: '1.5' } })],
        columns: [
          { columnId: 'region', primitive: 'integer', role: 'key' },
          { columnId: 'rate', primitive: 'decimal', role: 'output' },
        ],
      }),
      path: '$.rows[0].key[0]',
      reason: /column region: the host supplied a string where the declaration states integer/,
    },
    {
      name: 'a key spelling that is not the canonical one',
      document: lookupDocument({
        columns: [
          { columnId: 'region', primitive: 'decimal', role: 'key' },
          { columnId: 'rate', primitive: 'decimal', role: 'output' },
        ],
        rows: [row({ key: ['1.50'], output: { rate: '1.5' } })],
      }),
      path: '$.rows[0].key[0]',
      reason: /column region:.*canonical decimal/,
    },
    {
      name: 'an output value of another domain than its column',
      document: lookupDocument({
        columns: [
          { columnId: 'region', primitive: 'string', role: 'key' },
          { columnId: 'rate', primitive: 'money', role: 'output' },
        ],
        rows: [row({ output: { rate: 'not money' } })],
      }),
      path: '$.rows[0].output.rate',
      reason: /column rate:.*money/,
    },
    {
      name: 'a lookup row declaring an outcome',
      document: lookupDocument({ rows: [row({ outcome: 'PASS' })] }),
      path: '$.rows[0].outcome',
      reason: /is a lookup row and must not declare an outcome/,
    },
    {
      name: 'a lookup row declaring no output',
      document: lookupDocument({ rows: [row({ output: undefined })] }),
      path: '$.rows[0]',
      reason: /declares no output/,
    },
    {
      name: 'a decision row declaring no outcome',
      document: decisionDocument({ rows: [row()] }),
      path: '$.rows[0]',
      reason: /is a decision row and declares no outcome/,
    },
    {
      name: 'a PASS row declaring no output',
      document: decisionDocument({ rows: [row({ outcome: 'PASS', output: undefined })] }),
      path: '$.rows[0]',
      reason: /is a PASS row and declares no output/,
    },
    {
      name: 'an output whose members do not match the declared columns',
      document: lookupDocument({ rows: [row({ output: { rate: '1.5', band: 'high' } })] }),
      path: '$.rows[0].output',
      reason: /output members do not match the declared output columns/,
    },
    {
      name: 'two rows sharing one row id',
      document: lookupDocument({ rows: [row(), row({ key: ['north'] })] }),
      path: '$.rows[1].rowId',
      reason: /declares rowId row_metro twice/,
    },
    {
      name: 'two rows sharing one key under UNIQUE',
      document: lookupDocument({ rows: [row(), row({ rowId: 'row_north' })] }),
      path: '$.rows[1].key',
      reason: /has two rows with the same key row_north and row_metro/,
    },
    {
      name: 'rows stated as a record rather than a list',
      document: lookupDocument({ rows: { row_metro: row() } }),
      path: '$.rows',
      reason: /rows must be a JSON array/,
    },
  ])('refuses $name at $path', ({ document, path, reason }) => {
    const result = parseLookupTableDocument(JSON.stringify(document));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.path).toBe(path);
    expect(result.reason).toMatch(reason);
  });

  it.each<{ readonly name: string; readonly text: string; readonly path: string }>([
    { name: 'an empty document', text: '', path: '$' },
    { name: 'truncated JSON', text: '{"tableId":', path: '$.tableId' },
    { name: 'a bare null', text: 'null', path: '$' },
    { name: 'a bare list', text: '[]', path: '$' },
    { name: 'a bare string', text: '"t_price"', path: '$' },
    {
      name: 'a duplicate member name',
      text: '{"tableId":"t_price","tableId":"t_price"}',
      path: '$',
    },
    {
      name: 'a fraction where an integer belongs',
      text: '{"tableId":"t_price","tableVersion":1.5,"binding":"behavior","kind":"set","values":["a"]}',
      path: '$.tableVersion',
    },
    {
      name: 'a number spelled with an exponent',
      text: '{"tableId":"t_price","tableVersion":1e3,"binding":"behavior","kind":"set","values":["a"]}',
      path: '$.tableVersion',
    },
  ])('refuses $name as a refusal, never a throw', ({ text, path }) => {
    const result = parseLookupTableDocument(text);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.path).toBe(path);
    expect(result.reason.length).toBeGreaterThan(0);
  });
});

describe('isLookupTableDocument', () => {
  it.each([null, [], 't_price', 7, true, undefined])('refuses the non-document %j', (value) => {
    expect(isLookupTableDocument(value)).toBe(false);
  });

  it('admits every document the shipped fixtures state', () => {
    for (const name of ['dataset.set.json', 'dataset.lookup.json', 'dataset.decision.json']) {
      expect(isLookupTableDocument(JSON.parse(fixtureText(name))), name).toBe(true);
    }
  });

  it('refuses a record missing a required member and one of the wrong type', () => {
    expect(isLookupTableDocument({ ...lookupDocument(), tableId: undefined })).toBe(false);
    expect(isLookupTableDocument({ ...lookupDocument(), tableVersion: '2' })).toBe(false);
    expect(isLookupTableDocument({ ...lookupDocument(), binding: undefined })).toBe(false);
  });

  it('admits a prototype-less record and refuses one that inherits its members', () => {
    const document = lookupDocument();
    const shielded: Record<string, unknown> = Object.create(null);
    Object.assign(shielded, document);
    expect(isLookupTableDocument(shielded)).toBe(true);

    // A prototype-less record is data like any other, so a member the contract does not state is
    // refused on it exactly as it is on an ordinary object.
    const hostile: Record<string, unknown> = Object.create(null);
    Object.assign(hostile, document, { retired: true });
    expect(isLookupTableDocument(hostile)).toBe(false);

    // A record whose members live on its prototype is not the JSON object the contract describes:
    // reading it through the chain would admit a value the canonical copier refuses.
    expect(isLookupTableDocument(Object.create(document))).toBe(false);
  });

  it('refuses a required member supplied only by Object.prototype', () => {
    const { tableId: _omitted, ...document } = lookupDocument();
    Object.defineProperty(Object.prototype, 'tableId', {
      value: 't_price',
      configurable: true,
      writable: true,
      enumerable: false,
    });
    try {
      expect(isLookupTableDocument(document)).toBe(false);
      expect(parseLookupTableDocument(JSON.stringify(document))).toMatchObject({
        ok: false,
        path: '$.tableId',
      });
    } finally {
      Reflect.deleteProperty(Object.prototype, 'tableId');
    }
  });

  it('refuses an optional member explicitly set to undefined', () => {
    expect(
      isLookupTableDocument({
        tableId: 't_codes',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values: ['alpha'],
        effectiveFrom: undefined,
      }),
    ).toBe(false);
  });

  it('refuses a sparse list whose named member disguises the missing index', () => {
    const values = ['alpha'];
    values.length = 2;
    Object.defineProperty(values, 'retired', {
      value: true,
      enumerable: true,
      configurable: true,
      writable: true,
    });

    expect(
      isLookupTableDocument({
        tableId: 't_codes',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values,
      }),
    ).toBe(false);
  });

  it('refuses a class instance that carries the right members', () => {
    class Table {
      readonly tableId = 't_codes';
      readonly tableVersion = 1;
      readonly binding = 'behavior';
      readonly kind = 'set';
      readonly values = ['alpha'];
    }
    expect(isLookupTableDocument(new Table())).toBe(false);
  });

  it('refuses a member that is an accessor without invoking it', () => {
    let read = false;
    const document = {
      ...lookupDocument(),
      get tableId(): string {
        read = true;
        throw new Error('a document is data, never a trap');
      },
    };

    expect(isLookupTableDocument(document)).toBe(false);
    expect(read).toBe(false);
  });

  it('refuses a revoked proxy instead of throwing', () => {
    const revocable = Proxy.revocable({}, {});
    revocable.revoke();

    expect(isLookupTableDocument(revocable.proxy)).toBe(false);
  });

  it('admits the document a successful parse answered', () => {
    const document = parsed(parseLookupTableDocument(fixtureText('dataset.decision.json')));

    expect(isLookupTableDocument(document)).toBe(true);
  });
});

describe('the store admits through the same reader', () => {
  it('refuses a hand-built document the closed contract does not state', () => {
    const document = Object.assign({ ...priceTable }, { retired: true });

    expect(() => new MemoryLookupStore([document])).toThrow(/declares unknown member "retired"/);
  });

  it('refuses a document the parser refuses, with the same reason', () => {
    const document: LookupTableDocument = {
      ...priceTable,
      rows: [
        { rowId: 'row_metro', key: ['metro'], output: { rate: '1.5' } },
        { rowId: 'row_north', key: ['metro'], output: { rate: '2' } },
      ],
    };
    const result = parseLookupTableDocument(JSON.stringify(document));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    let refusal: unknown;
    try {
      new MemoryLookupStore([document]);
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(Error);
    if (!(refusal instanceof Error)) return;
    expect(refusal.message).toContain(result.reason);
  });

  it('refuses null with AxiomError instead of dereferencing tableId', () => {
    let thrown: unknown;
    try {
      new MemoryLookupStore([null as never]);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AxiomError);
    if (!(thrown instanceof AxiomError)) return;
    expect(thrown.code).toBe('ENGINE_ERROR');
    expect(thrown.path).toBe('$');
  });

  it('refuses a throwing tableId getter with AxiomError without invoking the getter', () => {
    let read = false;
    const document = {
      ...lookupDocument(),
      get tableId(): string {
        read = true;
        throw new Error('a document is data, never a trap');
      },
    };
    let thrown: unknown;
    try {
      new MemoryLookupStore([document as never]);
    } catch (error) {
      thrown = error;
    }
    expect(read).toBe(false);
    expect(thrown).toBeInstanceOf(AxiomError);
    if (!(thrown instanceof AxiomError)) return;
    expect(thrown.code).toBe('ENGINE_ERROR');
    expect(thrown.path).toBe('$');
  });

  it('refuses a revoked proxy with AxiomError instead of a raw TypeError', () => {
    const revocable = Proxy.revocable({}, {});
    revocable.revoke();
    let thrown: unknown;
    try {
      new MemoryLookupStore([revocable.proxy as never]);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AxiomError);
    if (!(thrown instanceof AxiomError)) return;
    expect(thrown.code).toBe('ENGINE_ERROR');
    expect(thrown.path).toBe('$');
  });
});

describe('the shared dataset limits contract on the lookup door', () => {
  it('publishes the four shared dataset bounds', () => {
    expect(DATASET_LIMITS).toEqual({
      maxInputBytes: 16 * 1024 * 1024,
      maxRows: 50_000,
      maxColumns: 256,
      maxCellBytes: 64 * 1024,
    });
  });

  it('is frozen, so a caller cannot mutate the shared ceilings', () => {
    expect(Object.isFrozen(DATASET_LIMITS)).toBe(true);
    expect(() => Object.assign(DATASET_LIMITS, { maxRows: 1 })).toThrow(TypeError);
    expect(DATASET_LIMITS.maxRows).toBe(50_000);
  });
});

/**
 * The four shared dataset bounds as the reader enforces them.
 *
 * A document arrives either as text a host parsed or as a value a host already holds, and neither
 * carries a size guarantee: the text path is capped at the input ceiling, while the value path has
 * no bytes to count. Every case below states the ceiling exactly, then one past it, so a guard
 * that is off by one is as visible as a missing one.
 */

/** `count` declared columns: one string key, then decimal outputs, all identifiers. */
function wideColumns(count: number): DatasetColumn[] {
  const columns: DatasetColumn[] = [{ columnId: 'k0', primitive: 'string', role: 'key' }];
  for (let index = 1; index < count; index += 1) {
    columns.push({ columnId: `c${index}`, primitive: 'decimal', role: 'output' });
  }
  return columns;
}

/** A behavior-bound keyed table stating `count` declared columns and no rows. */
function wideTable(kind: 'lookup' | 'decision_table', count: number): LookupTableDocument {
  return {
    tableId: 't_wide',
    tableVersion: 1,
    binding: 'behavior',
    kind,
    hitPolicy: 'FIRST',
    columns: wideColumns(count),
    rows: [],
  };
}

/** A behavior-bound `FIRST` lookup table over one key column, stating `count` rows. */
function rowsTable(count: number): LookupTableDocument {
  const rows: LookupRow[] = [];
  for (let index = 0; index < count; index += 1) {
    rows.push({ rowId: `r${index}`, key: ['metro'], output: { rate: '1' } });
  }
  return {
    tableId: 't_rows',
    tableVersion: 1,
    binding: 'behavior',
    kind: 'lookup',
    hitPolicy: 'FIRST',
    columns: [
      { columnId: 'region', primitive: 'string', role: 'key' },
      { columnId: 'rate', primitive: 'decimal', role: 'output' },
    ],
    rows,
  };
}

/** A behavior-bound set stating `count` membership values. */
function valueSet(count: number): LookupTableDocument {
  const values: string[] = [];
  for (let index = 0; index < count; index += 1) values.push(`v${index}`);
  return { tableId: 't_codes', tableVersion: 1, binding: 'behavior', kind: 'set', values };
}

/**
 * A valid set document whose text is exactly `bytes` UTF-8 bytes long.
 *
 * The payload is spread over entries small enough for the per-cell ceiling, and `é` (one UTF-16
 * unit, two UTF-8 bytes) absorbs any even remainder, so a total can be hit exactly rather than
 * approximately. The closing `]}` are ASCII, which keeps the first crossing byte inside the last
 * character of an over-limit text.
 */
function setTextOfUtf8Bytes(bytes: number): string {
  const head = '{"tableId":"t_codes","tableVersion":1,"binding":"behavior","kind":"set","values":[';
  const tail = ']}';
  const entries = 300;
  const overhead = head.length + tail.length + entries * 2 + (entries - 1);
  const payload = bytes - overhead;
  const each = Math.floor(payload / entries);
  const remainder = payload - each * entries;
  const values: string[] = [];
  for (let index = 0; index < entries; index += 1) {
    const size = each + (index < remainder ? 1 : 0);
    values.push(`"${'é'.repeat(Math.floor(size / 2))}${size % 2 === 0 ? '' : 'a'}"`);
  }
  return `${head}${values.join(',')}${tail}`;
}

/** Trap counters a fail-fast width guard must leave at zero. */
interface ReflectionTraps {
  ownKeys: number;
  descriptors: number;
}

/**
 * An array proxy that answers `length` without holding that many indices.
 *
 * A length is free to state and expensive to believe: the reader must refuse it from the number
 * alone, before the engine asks the proxy for its own keys or their descriptors.
 */
function lengthLyingArray(length: number): { value: unknown; traps: ReflectionTraps } {
  const target: unknown[] = [];
  const traps: ReflectionTraps = { ownKeys: 0, descriptors: 0 };
  const value = new Proxy(target, {
    get: (inner, key, receiver) => (key === 'length' ? length : Reflect.get(inner, key, receiver)),
    ownKeys: (inner) => {
      traps.ownKeys += 1;
      return Reflect.ownKeys(inner);
    },
    getOwnPropertyDescriptor: (inner, key) => {
      traps.descriptors += 1;
      return Reflect.getOwnPropertyDescriptor(inner, key);
    },
  });
  return { value, traps };
}

/** An object proxy over `size` own data members, counting the reflection traps it receives. */
function countingRecord(size: number): {
  readonly value: Record<string, unknown>;
  readonly traps: ReflectionTraps;
} {
  const target: Record<string, unknown> = {};
  for (let index = 0; index < size; index += 1) target[`x${index}`] = 'v';
  const traps: ReflectionTraps = { ownKeys: 0, descriptors: 0 };
  const value = new Proxy(target, {
    ownKeys: (inner) => {
      traps.ownKeys += 1;
      return Reflect.ownKeys(inner);
    },
    getOwnPropertyDescriptor: (inner, key) => {
      traps.descriptors += 1;
      return Reflect.getOwnPropertyDescriptor(inner, key);
    },
  });
  return { value, traps };
}

/**
 * Refuses a document whose proxied record the reader must bound before reflecting it, returning the
 * refusal detail and what the object was asked for.
 */
function overWideRecordRefusal(
  build: (record: Record<string, unknown>) => unknown,
  size: number,
): { readonly detail: string; readonly traps: ReflectionTraps } {
  const record = countingRecord(size);
  const refused = createMemoryLookupStore([build(record.value) as never]);
  if (refused.ok) throw new Error(`expected the ${String(size)}-member record to be refused`);
  return { detail: refused.refusal.detail, traps: record.traps };
}

/** A lookup table whose one output column is a money cell. */
function moneyTable(cell: unknown): Record<string, unknown> {
  return {
    tableId: 't_price',
    tableVersion: 1,
    binding: 'behavior',
    kind: 'lookup',
    hitPolicy: 'FIRST',
    columns: [
      { columnId: 'region', primitive: 'string', role: 'key' },
      { columnId: 'rate', primitive: 'money', role: 'output' },
    ],
    rows: [{ rowId: 'r0', key: ['metro'], output: { rate: cell } }],
  };
}

/** `count` copies of one key value, for a row that states a key cell per column. */
function repeatedKey(count: number): string[] {
  return Array.from({ length: count }, () => 'metro');
}

/** The refusal a document outside the bounds answers, failing the case when it reads. */
function refusalOf(document: unknown): {
  readonly path: string;
  readonly reason: string;
} {
  const result = parseLookupTableDocument(JSON.stringify(document));
  if (result.ok) throw new Error(`expected ${result.document.tableId} to be refused`);
  return result;
}

describe('the unified dataset bounds at the reader', () => {
  describe('input size', () => {
    it('admits text at exactly the 16 MiB UTF-8 input ceiling', () => {
      const text = setTextOfUtf8Bytes(DATASET_LIMITS.maxInputBytes);
      expect(Buffer.byteLength(text, 'utf8')).toBe(DATASET_LIMITS.maxInputBytes);

      expect(parseLookupTableDocument(text).ok).toBe(true);
    });

    it('refuses one byte past the input ceiling, naming the limit and the crossing byte', () => {
      const text = setTextOfUtf8Bytes(DATASET_LIMITS.maxInputBytes);
      const overLimit = `${text.slice(0, text.length - 3)}a${text.slice(text.length - 3)}`;
      expect(Buffer.byteLength(overLimit, 'utf8')).toBe(DATASET_LIMITS.maxInputBytes + 1);

      expect(parseLookupTableDocument(overLimit)).toEqual({
        ok: false,
        path: '$',
        reason: `the dataset text exceeds the 16777216-byte (16 MiB) input limit at byte 16777217`,
      });
    });

    it('refuses over-limit malformed text for its size rather than its syntax', () => {
      const result = parseLookupTableDocument(`{${'a'.repeat(DATASET_LIMITS.maxInputBytes)}`);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.path).toBe('$');
      expect(result.reason).toMatch(/16777216-byte \(16 MiB\) input limit at byte 16777217/);
    });

    it('names the byte where a two-byte character that straddles the ceiling starts', () => {
      // One ASCII byte and whole two-byte characters fill every byte but the last admitted one, so
      // the closing `é` starts on byte 16,777,216 and its second byte crosses the ceiling.
      const text = `a${'é'.repeat((DATASET_LIMITS.maxInputBytes - 2) / 2)}é`;
      expect(Buffer.byteLength(text, 'utf8')).toBe(DATASET_LIMITS.maxInputBytes + 1);

      const result = parseLookupTableDocument(text);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.reason).toMatch(/input limit at byte 16777216$/);
    });

    it.each<{ readonly name: string; readonly value: unknown }>([
      { name: 'null', value: null },
      { name: 'undefined', value: undefined },
      { name: 'a number', value: 7 },
      { name: 'an object', value: { tableId: 't_codes' } },
      { name: 'an array', value: ['t_codes'] },
    ])('refuses $name as a refusal rather than a throw', ({ value }) => {
      expect(parseLookupTableDocument(value)).toEqual({
        ok: false,
        path: '$',
        reason: 'the dataset text must be a string',
      });
    });
  });

  describe('rows and set entries', () => {
    it('admits exactly the row ceiling as text', () => {
      const atCeiling = rowsTable(DATASET_LIMITS.maxRows);

      expect(parseLookupTableDocument(JSON.stringify(atCeiling)).ok).toBe(true);
    });

    it('admits exactly the row ceiling as a value', () => {
      expect(isLookupTableDocument(rowsTable(DATASET_LIMITS.maxRows))).toBe(true);
    });

    it('installs a table holding exactly the row ceiling', () => {
      const store = new MemoryLookupStore([rowsTable(DATASET_LIMITS.maxRows)]);

      expect(store.resolve('t_rows', ['metro'])).toMatchObject({
        outcome: 'HIT',
        hitPolicy: 'FIRST',
      });
    });

    it('refuses the row past the ceiling at every door', () => {
      const pastCeiling = rowsTable(DATASET_LIMITS.maxRows + 1);

      expect(refusalOf(pastCeiling).path).toBe('$.rows[50000]');
      expect(isLookupTableDocument(pastCeiling)).toBe(false);
      expect(() => new MemoryLookupStore([pastCeiling])).toThrow(
        /rows states 50001 values; a dataset list holds at most 50000/,
      );
      expect(createMemoryLookupStore([pastCeiling])).toMatchObject({
        ok: false,
        refusal: { path: 't_rows', tableIndex: 0, tableId: 't_rows' },
      });
    });

    it('admits exactly the set entry ceiling and installs it', () => {
      const atCeiling = valueSet(DATASET_LIMITS.maxRows);

      expect(parseLookupTableDocument(JSON.stringify(atCeiling)).ok).toBe(true);
      expect(isLookupTableDocument(atCeiling)).toBe(true);
      const store = createMemoryLookupStore([atCeiling]);
      expect(store.ok).toBe(true);
      if (!store.ok) return;
      expect(store.store.contains('t_codes', 'v0')).toMatchObject({ outcome: 'MEMBER' });
    });

    it('refuses the set entry past the ceiling at every door', () => {
      const pastCeiling = valueSet(DATASET_LIMITS.maxRows + 1);

      expect(refusalOf(pastCeiling).path).toBe('$.values[50000]');
      expect(isLookupTableDocument(pastCeiling)).toBe(false);
      expect(createMemoryLookupStore([pastCeiling])).toMatchObject({
        ok: false,
        refusal: { path: 't_codes', tableIndex: 0, tableId: 't_codes' },
      });
    });
  });

  describe('logical columns', () => {
    it('admits a lookup table of 255 declared columns and refuses the 256th', () => {
      const atCeiling = wideTable('lookup', DATASET_LIMITS.maxColumns - 1);
      expect(parseLookupTableDocument(JSON.stringify(atCeiling)).ok).toBe(true);
      expect(isLookupTableDocument(atCeiling)).toBe(true);

      const pastCeiling = wideTable('lookup', DATASET_LIMITS.maxColumns);
      expect(refusalOf(pastCeiling).path).toBe('$.columns[255]');
      expect(isLookupTableDocument(pastCeiling)).toBe(false);
    });

    it('admits a decision table of 254 declared columns and refuses the 255th', () => {
      const atCeiling = wideTable('decision_table', DATASET_LIMITS.maxColumns - 2);
      expect(parseLookupTableDocument(JSON.stringify(atCeiling)).ok).toBe(true);
      expect(isLookupTableDocument(atCeiling)).toBe(true);

      const pastCeiling = wideTable('decision_table', DATASET_LIMITS.maxColumns - 1);
      expect(refusalOf(pastCeiling).path).toBe('$.columns[254]');
      expect(isLookupTableDocument(pastCeiling)).toBe(false);
    });
  });

  describe('row key and output width', () => {
    it('accepts output members in a different insertion order than their declarations', () => {
      const document = parsed(
        parseLookupTableDocument(
          JSON.stringify(
            lookupDocument({
              hitPolicy: 'FIRST',
              columns: [
                { columnId: 'region', primitive: 'string', role: 'key' },
                { columnId: 'rate', primitive: 'decimal', role: 'output' },
                { columnId: 'band', primitive: 'string', role: 'output' },
              ],
              rows: [row({ output: { band: 'high', rate: '1.5' } })],
            }),
          ),
        ),
      );

      const resolution = new MemoryLookupStore([document]).resolve(
        't_price',
        ['metro'],
        '2026-06-01',
      );
      expect(resolution).toMatchObject({
        outcome: 'HIT',
        rows: [{ output: { rate: '1.5', band: 'high' } }],
      });
    });

    it('refuses a same-width output that substitutes an undeclared member for a declared one', () => {
      const refused = refusalOf(
        lookupDocument({
          columns: [
            { columnId: 'region', primitive: 'string', role: 'key' },
            { columnId: 'rate', primitive: 'decimal', role: 'output' },
            { columnId: 'band', primitive: 'string', role: 'output' },
          ],
          rows: [row({ output: { rate: '1.5', tier: 'high' } })],
        }),
      );

      expect(refused.path).toBe('$.rows[0].output');
      expect(refused.reason).toMatch(/output members do not match the declared output columns/);
    });

    it('passes a 256-key row to the arity refusal and refuses a 257-key row before reflection', () => {
      const wide = lookupDocument({
        rows: [row({ key: repeatedKey(DATASET_LIMITS.maxColumns) })],
      });
      const atCeiling = refusalOf(wide);
      expect(atCeiling.path).toBe('$.rows[0].key');
      expect(atCeiling.reason).toMatch(/carries 256 key values for 1 key columns/);

      const pastCeiling = lookupDocument({
        rows: [row({ key: repeatedKey(DATASET_LIMITS.maxColumns + 1) })],
      });
      const refused = refusalOf(pastCeiling);
      expect(refused.path).toBe('$.rows[0].key[256]');
      expect(refused.reason).toMatch(/a dataset list holds at most 256/);
    });

    it('passes a 256-member output to the mismatch refusal and refuses 257 before reflection', () => {
      const atCeiling: Record<string, unknown> = { rate: '1.5' };
      for (let index = 0; index < DATASET_LIMITS.maxColumns - 1; index += 1) {
        atCeiling[`x${index}`] = '1.5';
      }
      expect(refusalOf(lookupDocument({ rows: [row({ output: atCeiling })] })).reason).toMatch(
        /output members do not match the declared output columns/,
      );

      const pastCeiling: Record<string, unknown> = { ...atCeiling, oneTooMany: '1.5' };
      const refused = refusalOf(lookupDocument({ rows: [row({ output: pastCeiling })] }));
      expect(refused.path).toBe('$.rows[0].output');
      expect(refused.reason).toMatch(/states more than 256 own members/);
    });
  });

  describe('scalar cells', () => {
    const ceiling = DATASET_LIMITS.maxCellBytes;

    it('admits a key cell at the 64 KiB ceiling and refuses one byte past it', () => {
      const atCeiling = lookupDocument({
        hitPolicy: 'FIRST',
        rows: [row({ key: ['a'.repeat(ceiling)] })],
      });
      expect(parseLookupTableDocument(JSON.stringify(atCeiling)).ok).toBe(true);

      const refused = refusalOf(
        lookupDocument({ hitPolicy: 'FIRST', rows: [row({ key: ['a'.repeat(ceiling + 1)] })] }),
      );
      expect(refused.path).toBe('$.rows[0].key[0]');
      expect(refused.reason).toMatch(/exceeds the 65536-byte \(64 KiB\) cell limit/);
    });

    it('counts astral characters as their four UTF-8 bytes', () => {
      const columns = [
        { columnId: 'region', primitive: 'string', role: 'key' },
        { columnId: 'label', primitive: 'string', role: 'output' },
      ];
      const emoji = '😀'.repeat(ceiling / 4);
      expect(Buffer.byteLength(emoji, 'utf8')).toBe(ceiling);
      expect(
        parseLookupTableDocument(
          JSON.stringify(
            lookupDocument({
              hitPolicy: 'FIRST',
              columns,
              rows: [row({ output: { label: emoji } })],
            }),
          ),
        ).ok,
      ).toBe(true);

      const refused = refusalOf(
        lookupDocument({
          hitPolicy: 'FIRST',
          columns,
          rows: [row({ output: { label: `${emoji}a` } })],
        }),
      );
      expect(refused.path).toBe('$.rows[0].output.label');
      expect(refused.reason).toMatch(/exceeds the 65536-byte \(64 KiB\) cell limit/);
    });

    it('counts three-byte BMP characters as three UTF-8 bytes', () => {
      const atCeiling = `${'☃'.repeat((ceiling - 1) / 3)}a`;
      expect(Buffer.byteLength(atCeiling, 'utf8')).toBe(ceiling);
      const atLimit = lookupDocument({
        hitPolicy: 'FIRST',
        rows: [row({ key: [atCeiling] })],
      });
      expect(parseLookupTableDocument(JSON.stringify(atLimit)).ok).toBe(true);

      const refused = refusalOf(
        lookupDocument({ hitPolicy: 'FIRST', rows: [row({ key: [`${atCeiling}a`] })] }),
      );
      expect(refused.path).toBe('$.rows[0].key[0]');
      expect(refused.reason).toMatch(/exceeds the 65536-byte \(64 KiB\) cell limit/);
    });

    it('bounds set entries, column ids and row ids by the same ceiling', () => {
      const setOver = {
        tableId: 't_codes',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values: ['a'.repeat(ceiling + 1)],
      };
      expect(refusalOf(setOver).path).toBe('$.values[0]');

      expect(
        refusalOf({
          ...wideTable('lookup', 1),
          columns: [{ columnId: 'a'.repeat(ceiling + 1), primitive: 'string', role: 'key' }],
        }),
      ).toMatchObject({
        path: '$.columns[0].columnId',
        reason: /columnId exceeds the 65536-byte \(64 KiB\) cell limit/,
      });

      expect(
        refusalOf(
          lookupDocument({
            hitPolicy: 'FIRST',
            rows: [row({ rowId: 'a'.repeat(ceiling + 1) })],
          }),
        ),
      ).toMatchObject({
        path: '$.rows[0].rowId',
        reason: /rowId exceeds the 65536-byte \(64 KiB\) cell limit/,
      });
    });

    it('bounds every money and quantity text member at the cell path', () => {
      expect(
        refusalOf(moneyTable({ minor: '1'.repeat(ceiling + 1), currency: 'AUD', scale: 2 })),
      ).toMatchObject({
        path: '$.rows[0].output.rate',
        reason: /the minor member exceeds the 65536-byte/,
      });
      expect(
        refusalOf(moneyTable({ minor: '1', currency: 'A'.repeat(ceiling + 1), scale: 2 })),
      ).toMatchObject({
        path: '$.rows[0].output.rate',
        reason: /the currency member exceeds the 65536-byte/,
      });

      const quantity = (cell: Record<string, unknown>): Record<string, unknown> =>
        lookupDocument({
          hitPolicy: 'FIRST',
          columns: [
            { columnId: 'mass', primitive: 'quantity', role: 'key', units: ['kg'], scale: 3 },
            { columnId: 'rate', primitive: 'decimal', role: 'output' },
          ],
          rows: [row({ key: [cell] })],
        });
      expect(refusalOf(quantity({ value: '1'.repeat(ceiling + 1), unit: 'kg' }))).toMatchObject({
        path: '$.rows[0].key[0]',
        reason: /the value member exceeds the 65536-byte/,
      });
      expect(refusalOf(quantity({ value: '1', unit: 'k'.repeat(ceiling + 1) }))).toMatchObject({
        path: '$.rows[0].key[0]',
        reason: /the unit member exceeds the 65536-byte/,
      });
    });

    it('names the oversized member of a set entry once at its entry path', () => {
      const refused = refusalOf({
        tableId: 't_codes',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values: [{ minor: '1'.repeat(ceiling + 1), currency: 'AUD', scale: 2 }],
      });

      expect(refused.path).toBe('$.values[0]');
      expect(refused.reason).toMatch(
        /^a set member: the minor member exceeds the 65536-byte \(64 KiB\) cell limit$/,
      );
    });

    it('admits a money member of exactly the ceiling and refuses one byte past it', () => {
      const atCeiling = moneyTable({ minor: '1'.repeat(ceiling), currency: 'AUD', scale: 2 });
      expect(parseLookupTableDocument(JSON.stringify(atCeiling)).ok).toBe(true);
      if (!isLookupTableDocument(atCeiling)) throw new Error('expected the table to read');
      expect(createMemoryLookupStore([atCeiling]).ok).toBe(true);

      const refused = refusalOf(
        moneyTable({ minor: '1'.repeat(ceiling + 1), currency: 'AUD', scale: 2 }),
      );
      expect(refused.path).toBe('$.rows[0].output.rate');
      expect(refused.reason).toMatch(/the minor member exceeds the 65536-byte/);
    });

    it('reports the exact oversized cell through the store and its factory', () => {
      const document = moneyTable({
        minor: '1'.repeat(ceiling + 1),
        currency: 'AUD',
        scale: 2,
      });

      const refused = createMemoryLookupStore([document as never]);
      expect(refused.ok).toBe(false);
      if (refused.ok) return;
      expect(refused.refusal).toMatchObject({
        path: 't_price.rows[0].output.rate',
        tableIndex: 0,
        tableId: 't_price',
      });
      expect(refused.refusal.detail).toMatch(/the minor member exceeds the 65536-byte/);
      expect(() => new MemoryLookupStore([document as never])).toThrow(
        /the minor member exceeds the 65536-byte/,
      );
    });

    it('refuses wrong-domain scalar records without invoking their accessors', () => {
      const reads: string[] = [];
      const cellWithAccessors = (names: readonly string[]): Record<string, unknown> => {
        const cell: Record<string, unknown> = {};
        for (const name of names) {
          Object.defineProperty(cell, name, {
            enumerable: true,
            configurable: true,
            get() {
              reads.push(name);
              throw new Error('a cell is data, never a trap');
            },
          });
        }
        return cell;
      };

      for (const cell of [
        cellWithAccessors(['minor', 'currency', 'scale']),
        cellWithAccessors(['value', 'unit']),
        cellWithAccessors(['amount', 'unit']),
      ]) {
        expect(isLookupTableDocument(lookupDocument({ rows: [row({ key: [cell] })] }))).toBe(false);
      }
      expect(reads).toEqual([]);
    });

    it('refuses an accessor on a cell or an output record without invoking it', () => {
      let cellRead = false;
      const cell: Record<string, unknown> = { currency: 'AUD', scale: 2 };
      Object.defineProperty(cell, 'minor', {
        enumerable: true,
        configurable: true,
        get() {
          cellRead = true;
          throw new Error('a cell is data, never a trap');
        },
      });
      expect(isLookupTableDocument(moneyTable(cell))).toBe(false);
      expect(cellRead).toBe(false);

      let outputRead = false;
      const output: Record<string, unknown> = {};
      Object.defineProperty(output, 'rate', {
        enumerable: true,
        configurable: true,
        get() {
          outputRead = true;
          throw new Error('an output is data, never a trap');
        },
      });
      expect(isLookupTableDocument(lookupDocument({ rows: [row({ output })] }))).toBe(false);
      expect(outputRead).toBe(false);
    });
  });

  describe('fail-fast width guards', () => {
    const overLimitArrays: readonly {
      readonly name: string;
      readonly length: number;
      readonly document: (list: unknown) => Record<string, unknown>;
      readonly detail: RegExp;
    }[] = [
      {
        name: 'values',
        length: DATASET_LIMITS.maxRows + 1,
        document: (list) => ({ ...valueSet(0), values: list }),
        detail: /values states 50001 values; a dataset list holds at most 50000/,
      },
      {
        name: 'columns',
        length: DATASET_LIMITS.maxColumns,
        document: (list) => ({ ...wideTable('lookup', 1), columns: list }),
        detail: /columns states 256 values; a dataset list holds at most 255/,
      },
      {
        name: 'rows',
        length: DATASET_LIMITS.maxRows + 1,
        document: (list) => ({ ...rowsTable(0), rows: list }),
        detail: /rows states 50001 values; a dataset list holds at most 50000/,
      },
      {
        name: 'row key',
        length: DATASET_LIMITS.maxColumns + 1,
        document: (list) => lookupDocument({ rows: [row({ key: list })] }),
        detail: /key states 257 values; a dataset list holds at most 256/,
      },
      {
        name: 'quantity units',
        length: DATASET_LIMITS.maxInputBytes + 1,
        document: (list) =>
          lookupDocument({
            columns: [
              { columnId: 'mass', primitive: 'quantity', role: 'key', units: list },
              { columnId: 'rate', primitive: 'decimal', role: 'output' },
            ],
            rows: [],
          }),
        detail: /units states 16777217 values; a dataset list holds at most 16777216/,
      },
    ];

    it.each(overLimitArrays)(
      'refuses an over-limit $name before reflecting it',
      ({ length, document, detail }) => {
        const list = lengthLyingArray(length);
        const built = document(list.value);

        expect(isLookupTableDocument(built)).toBe(false);
        const refused = createMemoryLookupStore([built as never]);
        expect(refused.ok).toBe(false);
        if (refused.ok) return;
        expect(refused.refusal.detail).toMatch(detail);
        // A length is a claim, not a list: the reader refuses it from the number alone, so the
        // proxy is never asked for its own keys or for one of their descriptors.
        expect(list.traps).toEqual({ ownKeys: 0, descriptors: 0 });
      },
    );

    it.each<{
      readonly name: string;
      readonly build: (record: Record<string, unknown>) => unknown;
    }>([
      {
        name: 'an output record',
        build: (record) => lookupDocument({ rows: [row({ output: record })] }),
      },
      { name: 'a money cell', build: (record) => moneyTable(record) },
    ])('refuses an over-wide $name before reflecting the whole object', ({ build }) => {
      const small = overWideRecordRefusal(build, 300);
      const large = overWideRecordRefusal(build, 4000);

      expect(large.detail).toMatch(/states more than 256 own members/);
      // `for...in` asks a proxy for its key list atomically, so one call is unavoidable; what the
      // guard bounds is the per-key descriptor work, which must stop at the ceiling rather than
      // grow with the object. The bound is a small multiple of the ceiling so it survives an engine
      // that probes a key twice, and a full walk of even 300 members exceeds it.
      expect(small.traps.ownKeys).toBe(1);
      expect(large.traps.ownKeys).toBe(1);
      expect(large.traps.descriptors).toBe(small.traps.descriptors);
      expect(large.traps.descriptors).toBeLessThanOrEqual(4 * (DATASET_LIMITS.maxColumns + 1));
    });
  });
});
