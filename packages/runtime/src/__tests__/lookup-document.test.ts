import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AxiomError,
  canonicalHash,
  isLookupTableDocument,
  parseLookupTableDocument,
} from '@azx-pbc/axiom-runtime';
import {
  DATASET_LIMITS,
  MemoryLookupStore,
  isLookupTableDocument as isLookupTableDocumentFromLookupDoor,
  parseLookupTableDocument as parseLookupTableDocumentFromLookupDoor,
} from '@azx-pbc/axiom-runtime/lookup';
import type { LookupTableDocument, LookupTableParseResult } from '@azx-pbc/axiom-runtime';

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
