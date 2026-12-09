import { describe, expect, it } from 'vitest';
import {
  AuthoringError,
  checkDatasetPin,
  createDatasetStore,
  createDatasetTable,
  datasetDigest,
  datasetPinChecks,
  parseDatasetCommand,
  publishDataset,
  readDatasetDocument,
  serializeDocument,
} from '@azx-pbc/axiom-builder';
import type {
  AuthoredDatasetDocument,
  AuthoringRefusalCode,
  DatasetCellInput,
  DatasetCommand,
  DatasetPin,
  DatasetRowSpec,
  DatasetState,
  DatasetStore,
} from '@azx-pbc/axiom-builder';
import type { DatasetColumn } from '@azx-pbc/axiom-runtime';
import type { CommandAuthor, MemberAuthors } from '../store/commands/coverage.js';
import { DATASET_COVERAGE, REFUSAL_COVERAGE } from '../store/commands/coverage.js';
import { authoringRefusal } from '../store/refusals.js';
import { DATASET_COMMAND_KIND_SET } from '../store/commands/shapes.js';
import { checkDatasetCandidate } from '../store/dataset-candidate.js';

/**
 * The dataset command family, end to end.
 *
 * A table is authored the way a Studio's grid does it: the constructor states the identity, the
 * clock and the kind, then commands write the columns, the rows and the policy. Every case reads the
 * document back through `serializeDocument` and the compiler's own load door, so the bytes a save
 * writes are the bytes the assertions are about.
 */

/** A coverage row's one author, or the owner list a shared shape names, flattened. */
function authorsOf<Author extends CommandAuthor>(value: MemberAuthors<Author>): readonly Author[] {
  return typeof value === 'string' ? [value] : value;
}

const PRICE_COLUMNS: readonly DatasetColumn[] = [
  { columnId: 'region', primitive: 'string', role: 'key' },
  { columnId: 'tier', primitive: 'integer', role: 'key' },
  { columnId: 'amount', primitive: 'money', role: 'output' },
];

function money(minor: string): DatasetCellInput {
  return { kind: 'money', value: { minor, currency: 'USD', scale: 2 } };
}

function text(value: string): DatasetCellInput {
  return { kind: 'string', value };
}

function integer(value: number): DatasetCellInput {
  return { kind: 'integer', value };
}

/** A `data`-bound price list with its three columns declared, and no rows yet. */
function lookupStore(): DatasetStore {
  const store = createDatasetStore(
    createDatasetTable({
      tableId: 't_prices',
      tableVersion: 2,
      kind: 'lookup',
      binding: 'data',
      effectiveFrom: '2026-01-01',
      effectiveTo: '2027-01-01',
      hitPolicy: 'UNIQUE',
    }),
  );
  const columns = store.dispatch({
    kind: 'setDatasetColumns',
    tableId: 't_prices',
    columns: [...PRICE_COLUMNS],
  });
  expect(columns).toMatchObject({ ok: true });
  return store;
}

function priceRow(rowId: string, region: string, tier: number, amount: string): DatasetRowSpec {
  return {
    rowId,
    key: [text(region), integer(tier)],
    output: { amount: money(amount) },
  };
}

function lookupWithRow(): DatasetStore {
  const store = lookupStore();
  expect(
    store.dispatch({
      kind: 'addDatasetRow',
      tableId: 't_prices',
      row: priceRow('row_us_gold', 'US', 1, '1250'),
    }),
  ).toMatchObject({ ok: true });
  return store;
}

function bytes(store: DatasetStore): string {
  return serializeDocument(store.getState().document);
}

/** The document a store holds, read back through the compiler's own load door. */
function reloaded(store: DatasetStore): AuthoredDatasetDocument {
  const read = readDatasetDocument(bytes(store));
  if (!read.ok) throw new Error(`the store's own bytes must load: ${read.refusal.detail}`);
  return read.document;
}

describe('a keyed table is authored row by row', () => {
  it('starts as a draft the compiler reports, and the first columns complete it', () => {
    const opening = createDatasetStore(
      createDatasetTable({
        tableId: 't_prices',
        tableVersion: 1,
        kind: 'lookup',
        binding: 'behavior',
        hitPolicy: 'UNIQUE',
      }),
    );

    // A table with no columns is a draft: the state reports the compiler's reason instead of
    // refusing to open, exactly as an empty schema does.
    expect(opening.getState().diagnostics.map((entry) => entry.code)).toContain('DATASET_INVALID');

    expect(
      opening.dispatch({
        kind: 'setDatasetColumns',
        tableId: 't_prices',
        columns: [...PRICE_COLUMNS],
      }),
    ).toMatchObject({ ok: true });
    expect(opening.getState().diagnostics).toEqual([]);
  });

  it('adds a row, and the reloaded document carries its key and output', () => {
    const store = lookupWithRow();
    const document = reloaded(store);

    expect(document.kind).toBe('lookup');
    if (document.kind !== 'lookup') throw new Error('the reloaded table is a lookup');
    expect(document.rows).toEqual([
      {
        rowId: 'row_us_gold',
        key: ['US', 1],
        output: { amount: { minor: '1250', currency: 'USD', scale: 2 } },
      },
    ]);
  });

  it('replaces a row value without disturbing its position', () => {
    const store = lookupWithRow();
    expect(
      store.dispatch({
        kind: 'addDatasetRow',
        tableId: 't_prices',
        row: priceRow('row_us_silver', 'US', 2, '900'),
      }),
    ).toMatchObject({ ok: true });

    expect(
      store.dispatch({
        kind: 'replaceDatasetRow',
        tableId: 't_prices',
        rowId: 'row_us_gold',
        row: priceRow('row_us_gold', 'US', 1, '1500'),
      }),
    ).toMatchObject({ ok: true });

    const document = reloaded(store);
    if (document.kind !== 'lookup') throw new Error('the reloaded table is a lookup');
    expect(document.rows.map((row) => row.rowId)).toEqual(['row_us_gold', 'row_us_silver']);
    expect(document.rows[0]?.output).toEqual({
      amount: { minor: '1500', currency: 'USD', scale: 2 },
    });
  });

  it('removes a row and reports the older revision', () => {
    const store = lookupWithRow();
    const before = bytes(store);

    expect(
      store.dispatch({ kind: 'removeDatasetRow', tableId: 't_prices', rowId: 'row_us_gold' }),
    ).toMatchObject({ ok: true });
    expect(bytes(store)).not.toBe(before);

    const document = reloaded(store);
    if (document.kind !== 'lookup') throw new Error('the reloaded table is a lookup');
    expect(document.rows).toEqual([]);
  });

  it('writes one key cell and one output cell with their typed inputs', () => {
    const store = lookupWithRow();
    expect(
      store.dispatch({
        kind: 'setDatasetCell',
        tableId: 't_prices',
        rowId: 'row_us_gold',
        columnId: 'region',
        input: text('CA'),
      }),
    ).toMatchObject({ ok: true });
    expect(
      store.dispatch({
        kind: 'setDatasetCell',
        tableId: 't_prices',
        rowId: 'row_us_gold',
        columnId: 'amount',
        input: money('1800'),
      }),
    ).toMatchObject({ ok: true });

    const document = reloaded(store);
    if (document.kind !== 'lookup') throw new Error('the reloaded table is a lookup');
    expect(document.rows[0]).toEqual({
      rowId: 'row_us_gold',
      key: ['CA', 1],
      output: { amount: { minor: '1800', currency: 'USD', scale: 2 } },
    });
  });

  it('states a decision row’s verdict, requiring an output on PASS', () => {
    const store = createDatasetStore(
      createDatasetTable({
        tableId: 't_bands',
        tableVersion: 1,
        kind: 'decision_table',
        binding: 'behavior',
        hitPolicy: 'FIRST',
      }),
    );
    store.dispatch({
      kind: 'setDatasetColumns',
      tableId: 't_bands',
      columns: [
        { columnId: 'score', primitive: 'integer', role: 'key' },
        { columnId: 'band', primitive: 'string', role: 'output' },
      ],
    });
    expect(
      store.dispatch({
        kind: 'addDatasetRow',
        tableId: 't_bands',
        row: {
          rowId: 'row_a',
          key: [integer(10)],
          outcome: 'PASS',
          output: { band: text('A') },
        },
      }),
    ).toMatchObject({ ok: true });
    expect(
      store.dispatch({
        kind: 'addDatasetRow',
        tableId: 't_bands',
        row: { rowId: 'row_b', key: [integer(20)], outcome: 'FAIL' },
      }),
    ).toMatchObject({ ok: true });

    const document = reloaded(store);
    if (document.kind !== 'decision_table')
      throw new Error('the reloaded table is a decision table');
    expect(document.rows).toEqual([
      { rowId: 'row_a', key: [10], outcome: 'PASS', output: { band: 'A' } },
      { rowId: 'row_b', key: [20], outcome: 'FAIL' },
    ]);
  });

  it('writes a set table’s membership domain, and nothing else', () => {
    const store = createDatasetStore(
      createDatasetTable({ tableId: 't_codes', tableVersion: 1, kind: 'set', binding: 'behavior' }),
    );
    expect(store.getState().diagnostics.map((entry) => entry.code)).toContain('DATASET_INVALID');
    expect(
      store.dispatch({
        kind: 'setDatasetValues',
        tableId: 't_codes',
        values: ['US', 'CA', 'MX'],
      }),
    ).toMatchObject({ ok: true });

    const document = reloaded(store);
    if (document.kind !== 'set') throw new Error('the reloaded table is a set');
    expect(document.values).toEqual(['US', 'CA', 'MX']);
  });

  it('moves a table between hit policies, dropping the cap with COLLECT', () => {
    const store = lookupWithRow();
    expect(
      store.dispatch({
        kind: 'setDatasetHitPolicy',
        tableId: 't_prices',
        policy: { hitPolicy: 'COLLECT', collectLimit: 100 },
      }),
    ).toMatchObject({ ok: true });
    let document = reloaded(store);
    expect(document.kind === 'lookup' ? document.hitPolicy : undefined).toBe('COLLECT');
    expect(
      document.kind === 'lookup' && document.hitPolicy === 'COLLECT'
        ? document.collectLimit
        : undefined,
    ).toBe(100);

    expect(
      store.dispatch({
        kind: 'setDatasetHitPolicy',
        tableId: 't_prices',
        policy: { hitPolicy: 'FIRST' },
      }),
    ).toMatchObject({ ok: true });
    document = reloaded(store);
    expect(
      document.kind === 'lookup' && document.hitPolicy === 'COLLECT'
        ? document.collectLimit
        : undefined,
    ).toBeUndefined();
    expect(document.kind === 'lookup' ? document.hitPolicy : undefined).toBe('FIRST');
  });

  it('moves a data table’s half-open window', () => {
    const store = lookupStore();
    expect(
      store.dispatch({
        kind: 'setDatasetEffectiveRange',
        tableId: 't_prices',
        effectiveFrom: '2027-01-01',
        effectiveTo: '2028-01-01',
      }),
    ).toMatchObject({ ok: true });
    const document = reloaded(store);
    expect(document.binding).toBe('data');
    expect(document.binding === 'data' ? document.effectiveFrom : undefined).toBe('2027-01-01');
    expect(document.binding === 'data' ? document.effectiveTo : undefined).toBe('2028-01-01');
  });
});

describe('undo and redo are byte-identical', () => {
  it('walks dispatch, undo, undo, redo, redo back to the same bytes', () => {
    const store = lookupStore();
    const opening = bytes(store);

    expect(
      store.dispatch({
        kind: 'addDatasetRow',
        tableId: 't_prices',
        row: priceRow('row_us_gold', 'US', 1, '1250'),
      }),
    ).toMatchObject({ ok: true });
    const added = bytes(store);
    expect(added).not.toBe(opening);

    expect(
      store.dispatch({
        kind: 'setDatasetCell',
        tableId: 't_prices',
        rowId: 'row_us_gold',
        columnId: 'amount',
        input: money('1500'),
      }),
    ).toMatchObject({ ok: true });
    const edited = bytes(store);
    expect(edited).not.toBe(added);

    expect(
      store.dispatch({
        kind: 'replaceDatasetRow',
        tableId: 't_prices',
        rowId: 'row_us_gold',
        row: priceRow('row_us_gold', 'US', 1, '2000'),
      }),
    ).toMatchObject({ ok: true });
    const replaced = bytes(store);
    expect(replaced).not.toBe(edited);

    expect(store.undo()).toMatchObject({ ok: true });
    expect(bytes(store)).toBe(edited);
    expect(store.undo()).toMatchObject({ ok: true });
    expect(bytes(store)).toBe(added);
    expect(store.redo()).toMatchObject({ ok: true });
    expect(bytes(store)).toBe(edited);
    expect(store.redo()).toMatchObject({ ok: true });
    expect(bytes(store)).toBe(replaced);

    // A second store replaying the same commands reaches the same bytes, so the chain is a
    // function of the commands rather than of the objects the first store happened to hold.
    const replayed = lookupStore();
    replayed.dispatch({
      kind: 'addDatasetRow',
      tableId: 't_prices',
      row: priceRow('row_us_gold', 'US', 1, '1250'),
    });
    replayed.dispatch({
      kind: 'setDatasetCell',
      tableId: 't_prices',
      rowId: 'row_us_gold',
      columnId: 'amount',
      input: money('1500'),
    });
    replayed.dispatch({
      kind: 'replaceDatasetRow',
      tableId: 't_prices',
      rowId: 'row_us_gold',
      row: priceRow('row_us_gold', 'US', 1, '2000'),
    });
    expect(bytes(replayed)).toBe(replaced);
  });

  it('merges consecutive edits of one cell into one undo step', () => {
    const store = lookupWithRow();
    const before = bytes(store);
    store.dispatch({
      kind: 'setDatasetCell',
      tableId: 't_prices',
      rowId: 'row_us_gold',
      columnId: 'amount',
      input: money('1500'),
    });
    const first = store.dispatch({
      kind: 'setDatasetCell',
      tableId: 't_prices',
      rowId: 'row_us_gold',
      columnId: 'amount',
      input: money('1750'),
    });

    expect(first).toMatchObject({ ok: true, effects: { coalesced: true } });
    expect(store.undo()).toMatchObject({ ok: true });
    expect(bytes(store)).toBe(before);
  });
});

describe('the pin is honest', () => {
  it('answers a version-only pin from the document the store holds', () => {
    const store = lookupWithRow();
    const check = checkDatasetPin(
      { tableId: 't_prices', tableVersion: 2 },
      store.getState().document,
    );
    expect(check.status).toBe('match');
  });

  it('reports the state after a row edit changes the pinned bytes', () => {
    const store = lookupStore();
    const pinned = datasetDigest(store.getState().document);
    const withPin = createDatasetStore(store.getState().document, {
      pin: { tableId: 't_prices', tableVersion: 2, sha256: pinned },
    });
    expect(withPin.getState().pin?.status).toBe('match');

    expect(
      withPin.dispatch({
        kind: 'addDatasetRow',
        tableId: 't_prices',
        row: priceRow('row_us_gold', 'US', 1, '1250'),
      }),
    ).toMatchObject({ ok: true });

    // The rows now hash to something else under the same version, so the state must say so.
    expect(withPin.getState().pin?.status).toBe('digest_mismatch');
  });

  it('refuses to publish bytes a digest pin does not name', () => {
    const store = lookupWithRow();
    const document = store.getState().document;
    const stale: DatasetPin = {
      tableId: 't_prices',
      tableVersion: 2,
      sha256: '0'.repeat(64),
    };

    const publication = publishDataset(document, stale);
    expect(publication.ok ? {} : publication.refusal.code).toBe('DATASET_PIN_MISMATCH');
    expect(publication.ok ? {} : publication.refusal.repair).toMatch(/advance `tableVersion`/u);

    const honest = publishDataset(document, {
      tableId: 't_prices',
      tableVersion: 2,
      sha256: datasetDigest(document),
    });
    expect(honest).toMatchObject({ ok: true });
    if (!honest.ok) throw new Error('a matching pin publishes');
    expect(honest.text).toBe(serializeDocument(document));
    expect(honest.pin?.status).toBe('match');
  });

  it('names the version mismatch, and reports an unserved pin', () => {
    const store = lookupWithRow();
    const moved = publishDataset(store.getState().document, {
      tableId: 't_prices',
      tableVersion: 3,
    });
    expect(moved.ok ? {} : moved.refusal.code).toBe('DATASET_PIN_MISMATCH');
    expect(moved.ok ? {} : moved.refusal.detail).toContain('version 3');

    const checks = datasetPinChecks(
      [
        { tableId: 't_prices', tableVersion: 2 },
        { tableId: 't_absent', tableVersion: 1 },
      ],
      [store.getState().document],
    );
    expect(checks.map((check) => check.status)).toEqual(['match', 'unserved']);
  });

  it('publishes without a pin when the caller states none', () => {
    const store = lookupWithRow();
    const publication = publishDataset(store.getState().document);
    expect(publication).toMatchObject({
      ok: true,
      sha256: datasetDigest(store.getState().document),
    });
  });
});

describe('every dataset refusal names the row, the column and the repair', () => {
  interface DispatchCase {
    readonly label: string;
    readonly code: AuthoringRefusalCode;
    readonly arrange: () => DatasetStore;
    readonly command: DatasetCommand;
    readonly rowKey?: string;
    readonly column?: string;
  }

  /** A decision table with one PASS row, for the outcome rules. */
  function decisionStore(): DatasetStore {
    const store = createDatasetStore(
      createDatasetTable({
        tableId: 't_bands',
        tableVersion: 1,
        kind: 'decision_table',
        binding: 'behavior',
        hitPolicy: 'UNIQUE',
      }),
    );
    store.dispatch({
      kind: 'setDatasetColumns',
      tableId: 't_bands',
      columns: [
        { columnId: 'score', primitive: 'integer', role: 'key' },
        { columnId: 'band', primitive: 'string', role: 'output' },
      ],
    });
    store.dispatch({
      kind: 'addDatasetRow',
      tableId: 't_bands',
      row: { rowId: 'row_a', key: [integer(10)], outcome: 'PASS', output: { band: text('A') } },
    });
    return store;
  }

  const cases: readonly DispatchCase[] = [
    {
      label: 'a command dispatched to a table the store does not hold',
      code: 'UNKNOWN_TABLE',
      arrange: lookupStore,
      command: {
        kind: 'setDatasetValues',
        tableId: 't_other',
        values: ['US'],
      },
    },
    {
      label: 'a cell on a row the table does not hold',
      code: 'UNKNOWN_ROW',
      arrange: lookupWithRow,
      command: {
        kind: 'setDatasetCell',
        tableId: 't_prices',
        rowId: 'row_absent',
        columnId: 'amount',
        input: money('1'),
      },
    },
    {
      label: 'a cell of a column the table does not declare',
      code: 'UNKNOWN_COLUMN',
      arrange: lookupWithRow,
      command: {
        kind: 'setDatasetCell',
        tableId: 't_prices',
        rowId: 'row_us_gold',
        columnId: 'absent',
        input: money('1'),
      },
    },
    {
      label: 'an output member that is not an output column',
      code: 'UNKNOWN_COLUMN',
      arrange: lookupStore,
      command: {
        kind: 'addDatasetRow',
        tableId: 't_prices',
        row: {
          rowId: 'row_us_gold',
          key: [text('US'), integer(1)],
          output: { absent: money('1') },
        },
      },
      column: 'absent',
    },
    {
      label: 'a cell whose typed input is not its column’s primitive',
      code: 'INVALID_CELL',
      arrange: lookupWithRow,
      command: {
        kind: 'setDatasetCell',
        tableId: 't_prices',
        rowId: 'row_us_gold',
        columnId: 'amount',
        input: text('1500'),
      },
      column: 'amount',
    },
    {
      label: 'a decimal cell that is not canonical',
      code: 'INVALID_CELL',
      arrange: () => {
        const store = createDatasetStore(
          createDatasetTable({
            tableId: 't_score',
            tableVersion: 1,
            kind: 'lookup',
            binding: 'behavior',
            hitPolicy: 'FIRST',
          }),
        );
        store.dispatch({
          kind: 'setDatasetColumns',
          tableId: 't_score',
          columns: [
            { columnId: 'grade', primitive: 'string', role: 'key' },
            { columnId: 'points', primitive: 'decimal', role: 'output' },
          ],
        });
        store.dispatch({
          kind: 'addDatasetRow',
          tableId: 't_score',
          row: {
            rowId: 'row_a',
            key: [text('A')],
            output: { points: { kind: 'decimal', value: '1.5' } },
          },
        });
        return store;
      },
      command: {
        kind: 'setDatasetCell',
        tableId: 't_score',
        rowId: 'row_a',
        columnId: 'points',
        input: { kind: 'decimal', value: '2.50' },
      },
      column: 'points',
    },
    {
      label: 'a row id the table already states',
      code: 'DUPLICATE_ID',
      arrange: lookupWithRow,
      command: {
        kind: 'addDatasetRow',
        tableId: 't_prices',
        row: priceRow('row_us_gold', 'US', 9, '1'),
      },
    },
    {
      label: 'a second row with a key a UNIQUE table already holds',
      code: 'DUPLICATE_KEY',
      arrange: lookupWithRow,
      command: {
        kind: 'addDatasetRow',
        tableId: 't_prices',
        row: priceRow('row_us_other', 'US', 1, '999'),
      },
      rowKey: '["US",1]',
    },
    {
      label: 'a lookup row that states an outcome',
      code: 'INVALID_ROW',
      arrange: lookupStore,
      command: {
        kind: 'addDatasetRow',
        tableId: 't_prices',
        row: { ...priceRow('row_us_gold', 'US', 1, '1'), outcome: 'PASS' },
      },
    },
    {
      label: 'a decision row that states no outcome',
      code: 'INVALID_ROW',
      arrange: decisionStore,
      command: {
        kind: 'addDatasetRow',
        tableId: 't_bands',
        row: { rowId: 'row_b', key: [integer(20)], output: { band: text('B') } },
      },
    },
    {
      label: 'a PASS row that states no output',
      code: 'INVALID_ROW',
      arrange: decisionStore,
      command: {
        kind: 'addDatasetRow',
        tableId: 't_bands',
        row: { rowId: 'row_b', key: [integer(20)], outcome: 'PASS' },
      },
    },
    {
      label: 'a key vector of the wrong arity',
      code: 'INVALID_ROW',
      arrange: lookupStore,
      command: {
        kind: 'addDatasetRow',
        tableId: 't_prices',
        row: { rowId: 'row_us_gold', key: [text('US')], output: { amount: money('1') } },
      },
    },
    {
      label: 'a replaced row that renames itself',
      code: 'MALFORMED_COMMAND',
      arrange: lookupWithRow,
      command: {
        kind: 'replaceDatasetRow',
        tableId: 't_prices',
        rowId: 'row_us_gold',
        row: priceRow('row_other', 'US', 1, '1'),
      },
    },
    {
      label: 'columns without a key column',
      code: 'INVALID_COLUMNS',
      arrange: lookupStore,
      command: {
        kind: 'setDatasetColumns',
        tableId: 't_prices',
        columns: [{ columnId: 'amount', primitive: 'money', role: 'output' }],
      },
    },
    {
      label: 'a column declaration changed under rows that address it',
      code: 'INVALID_COLUMNS',
      arrange: lookupWithRow,
      command: {
        kind: 'setDatasetColumns',
        tableId: 't_prices',
        columns: [
          { columnId: 'market', primitive: 'string', role: 'key' },
          { columnId: 'tier', primitive: 'integer', role: 'key' },
          { columnId: 'amount', primitive: 'money', role: 'output' },
        ],
      },
    },
    {
      label: 'a membership domain written on a keyed table',
      code: 'INVALID_TABLE',
      arrange: lookupStore,
      command: { kind: 'setDatasetValues', tableId: 't_prices', values: ['US'] },
    },
    {
      label: 'a row written on a set table',
      code: 'INVALID_TABLE',
      arrange: () =>
        createDatasetStore(
          createDatasetTable({
            tableId: 't_codes',
            tableVersion: 1,
            kind: 'set',
            binding: 'behavior',
          }),
        ),
      command: {
        kind: 'addDatasetRow',
        tableId: 't_codes',
        row: { rowId: 'row_a', key: [text('US')], output: {} },
      },
    },
    {
      label: 'an effective range on a behavior table',
      code: 'INVALID_TABLE',
      arrange: decisionStore,
      command: {
        kind: 'setDatasetEffectiveRange',
        tableId: 't_bands',
        effectiveFrom: '2026-01-01',
        effectiveTo: '2026-06-01',
      },
    },
    {
      label: 'an empty half-open range',
      code: 'INVALID_TABLE',
      arrange: lookupStore,
      command: {
        kind: 'setDatasetEffectiveRange',
        tableId: 't_prices',
        effectiveFrom: '2027-01-01',
        effectiveTo: '2027-01-01',
      },
    },
    {
      label: 'a removal of a row the table does not hold',
      code: 'UNKNOWN_ROW',
      arrange: lookupWithRow,
      command: { kind: 'removeDatasetRow', tableId: 't_prices', rowId: 'row_absent' },
    },
    {
      label: 'a replacement of a row the table does not hold',
      code: 'UNKNOWN_ROW',
      arrange: lookupWithRow,
      command: {
        kind: 'replaceDatasetRow',
        tableId: 't_prices',
        rowId: 'row_absent',
        row: priceRow('row_absent', 'US', 5, '1'),
      },
    },
    {
      label: 'a hit policy written on a set table',
      code: 'INVALID_TABLE',
      arrange: () =>
        createDatasetStore(
          createDatasetTable({
            tableId: 't_codes',
            tableVersion: 1,
            kind: 'set',
            binding: 'behavior',
          }),
        ),
      command: {
        kind: 'setDatasetHitPolicy',
        tableId: 't_codes',
        policy: { hitPolicy: 'FIRST' },
      },
    },
    {
      label: 'columns written on a set table',
      code: 'INVALID_TABLE',
      arrange: () =>
        createDatasetStore(
          createDatasetTable({
            tableId: 't_codes',
            tableVersion: 1,
            kind: 'set',
            binding: 'behavior',
          }),
        ),
      command: {
        kind: 'setDatasetColumns',
        tableId: 't_codes',
        columns: [{ columnId: 'code', primitive: 'string', role: 'key' }],
      },
    },
    {
      label: 'a key cell that collides with another row under UNIQUE',
      code: 'DUPLICATE_KEY',
      arrange: () => {
        const store = lookupWithRow();
        store.dispatch({
          kind: 'addDatasetRow',
          tableId: 't_prices',
          row: priceRow('row_us_silver', 'US', 2, '900'),
        });
        return store;
      },
      command: {
        kind: 'setDatasetCell',
        tableId: 't_prices',
        rowId: 'row_us_silver',
        columnId: 'tier',
        input: integer(1),
      },
      rowKey: '["US",1]',
    },
  ];

  it.each(cases)('refuses $label as $code', ({ arrange, command, code, rowKey, column }) => {
    const store = arrange();
    const before = store.getState().document;
    const outcome = store.dispatch(command);

    expect(outcome).toMatchObject({ ok: false, refusal: { code } });
    if (outcome.ok) throw new Error('a refused command commits nothing');
    expect(outcome.refusal.repair.length).toBeGreaterThan(15);
    if (rowKey !== undefined) expect(outcome.refusal.rowKey).toBe(rowKey);
    if (column !== undefined) expect(outcome.refusal.column).toBe(column);
    // A refusal commits nothing: the state and the chain are untouched, by identity.
    expect(store.getState().document).toBe(before);
  });

  it('states every code the dataset and publish doors own', () => {
    const expected = Object.entries(REFUSAL_COVERAGE)
      .filter(([, door]) => door === 'dataset' || door === 'publish')
      .map(([code]) => code)
      .sort();
    // A dataset command may also answer a schema-door code (`MALFORMED_COMMAND`, `DUPLICATE_ID`);
    // those cases are the schema suite's, so this compares only the codes these doors own.
    // `DATASET_PIN_MISMATCH` and `STALE_EDITION` are about two documents rather than one
    // command, so each has a dedicated case below instead of a dispatch row.
    const proven = new Set<string>(
      [...cases.map((entry) => entry.code), 'DATASET_PIN_MISMATCH', 'STALE_EDITION'].filter(
        (code) => REFUSAL_COVERAGE[code as AuthoringRefusalCode] !== 'schema',
      ),
    );
    expect([...proven].sort()).toEqual(expected);
  });

  it('names a repair for a pin mismatch too', () => {
    const store = lookupWithRow();
    const publication = publishDataset(store.getState().document, {
      tableId: 't_prices',
      tableVersion: 2,
      sha256: 'f'.repeat(64),
    });
    if (publication.ok) throw new Error('a stale digest never publishes');
    expect(publication.refusal.code).toBe('DATASET_PIN_MISMATCH');
    expect(publication.refusal.repair).toMatch(/pinDataset/u);
  });

  it('names the stale-edition repair from its code, at the edition member', () => {
    const refusal = authoringRefusal(
      'STALE_EDITION',
      '$.schemaVersion',
      'this document states `schemaVersion` 1 and the published edition is 2',
    );
    expect(refusal.code).toBe('STALE_EDITION');
    expect(refusal.path).toBe('$.schemaVersion');
    expect(refusal.repair).toMatch(/^state the published edition/u);
  });
});

describe('a table is started only from an identity the contract admits', () => {
  const cases: readonly [string, () => AuthoredDatasetDocument][] = [
    [
      'a table id that is not an identifier',
      () =>
        createDatasetTable({
          tableId: 'T Prices',
          tableVersion: 1,
          kind: 'set',
          binding: 'behavior',
        }),
    ],
    [
      'a version below one',
      () =>
        createDatasetTable({
          tableId: 't_prices',
          tableVersion: 0,
          kind: 'set',
          binding: 'behavior',
        }),
    ],
    [
      'an empty data window',
      () =>
        createDatasetTable({
          tableId: 't_prices',
          tableVersion: 1,
          kind: 'set',
          binding: 'data',
          effectiveFrom: '2026-01-01',
          effectiveTo: '2026-01-01',
        }),
    ],
    [
      'a data window that ends before it starts',
      () =>
        createDatasetTable({
          tableId: 't_prices',
          tableVersion: 1,
          kind: 'set',
          binding: 'data',
          effectiveFrom: '2027-01-01',
          effectiveTo: '2026-01-01',
        }),
    ],
    [
      'a COLLECT cap above the contract’s bound',
      () =>
        createDatasetTable({
          tableId: 't_prices',
          tableVersion: 1,
          kind: 'lookup',
          binding: 'behavior',
          hitPolicy: 'COLLECT',
          collectLimit: 1001,
        }),
    ],
  ];

  it.each(cases)('refuses %s', (_label, make) => {
    expect(make).toThrow(AuthoringError);
  });

  it('reports a document wired to another table as `other_table`', () => {
    const store = lookupWithRow();
    const check = checkDatasetPin(
      { tableId: 't_other', tableVersion: 2 },
      store.getState().document,
    );
    expect(check.status).toBe('other_table');
  });

  it('refuses a cell of a row that declares no output', () => {
    const store = createDatasetStore(
      createDatasetTable({
        tableId: 't_bands',
        tableVersion: 1,
        kind: 'decision_table',
        binding: 'behavior',
        hitPolicy: 'FIRST',
      }),
    );
    store.dispatch({
      kind: 'setDatasetColumns',
      tableId: 't_bands',
      columns: [
        { columnId: 'score', primitive: 'integer', role: 'key' },
        { columnId: 'band', primitive: 'string', role: 'output' },
      ],
    });
    store.dispatch({
      kind: 'addDatasetRow',
      tableId: 't_bands',
      row: { rowId: 'row_b', key: [integer(20)], outcome: 'FAIL' },
    });

    const outcome = store.dispatch({
      kind: 'setDatasetCell',
      tableId: 't_bands',
      rowId: 'row_b',
      columnId: 'band',
      input: text('B'),
    });
    expect(outcome).toMatchObject({
      ok: false,
      refusal: { code: 'INVALID_ROW', rowId: 'row_b', column: 'band' },
    });
  });
});

describe('a stored dataset is read back through the compiler', () => {
  it('round-trips a set table’s bytes', () => {
    const store = createDatasetStore(
      createDatasetTable({ tableId: 't_codes', tableVersion: 3, kind: 'set', binding: 'behavior' }),
    );
    store.dispatch({ kind: 'setDatasetValues', tableId: 't_codes', values: ['US', 'CA'] });

    const stored = bytes(store);
    const read = readDatasetDocument(stored);
    if (!read.ok) throw new Error(read.refusal.detail);
    expect(serializeDocument(read.document)).toBe(stored);
  });

  it('round-trips a decision table’s bytes', () => {
    const store = createDatasetStore(
      createDatasetTable({
        tableId: 't_bands',
        tableVersion: 4,
        kind: 'decision_table',
        binding: 'behavior',
        hitPolicy: 'COLLECT',
        collectLimit: 50,
      }),
    );
    store.dispatch({
      kind: 'setDatasetColumns',
      tableId: 't_bands',
      columns: [
        { columnId: 'score', primitive: 'integer', role: 'key' },
        { columnId: 'band', primitive: 'string', role: 'output' },
      ],
    });
    store.dispatch({
      kind: 'addDatasetRow',
      tableId: 't_bands',
      row: { rowId: 'row_a', key: [integer(10)], outcome: 'PASS', output: { band: text('A') } },
    });
    store.dispatch({
      kind: 'addDatasetRow',
      tableId: 't_bands',
      row: { rowId: 'row_b', key: [integer(20)], outcome: 'DEFERRED' },
    });

    const stored = bytes(store);
    const read = readDatasetDocument(stored);
    if (!read.ok) throw new Error(read.refusal.detail);
    expect(serializeDocument(read.document)).toBe(stored);
  });

  it('authors and round-trips a quantity as a `set` membership value', () => {
    const store = createDatasetStore(
      createDatasetTable({
        tableId: 't_measures',
        tableVersion: 1,
        kind: 'set',
        binding: 'behavior',
      }),
    );
    const outcome = store.dispatch({
      kind: 'setDatasetValues',
      tableId: 't_measures',
      values: [
        { value: '12.5', unit: 'sqm' },
        { value: '4', unit: 'each' },
      ],
    });
    if (!outcome.ok) throw new Error(outcome.refusal.detail);

    const stored = bytes(store);
    expect(stored).toContain('"unit":"sqm"');
    const read = readDatasetDocument(stored);
    if (!read.ok) throw new Error(read.refusal.detail);
    expect(serializeDocument(read.document)).toBe(stored);
  });

  it('refuses a quantity membership value whose pair is not the metaschema’s', () => {
    expect(
      parseDatasetCommand({
        kind: 'setDatasetValues',
        tableId: 't_measures',
        values: [{ value: '1e3', unit: 'sqm' }],
      }),
    ).toMatchObject({
      ok: false,
      refusal: { code: 'MALFORMED_COMMAND', detail: expect.stringContaining('quantity') },
    });
  });

  it('round-trips its bytes through readDatasetDocument', () => {
    const store = lookupWithRow();
    const stored = bytes(store);
    const read = readDatasetDocument(stored);
    if (!read.ok) throw new Error(read.refusal.detail);
    expect(serializeDocument(read.document)).toBe(stored);
  });

  it('refuses text the dataset compiler refuses', () => {
    const read = readDatasetDocument('{"tableId":"t_broken"}');
    expect(read.ok).toBe(false);
    if (read.ok) throw new Error('an incomplete table does not load');
    expect(read.refusal.code).toBe('INVALID_STRUCTURE');
  });

  it('maps an over-bound JSON dataset to INVALID_STRUCTURE preserving path and detail', () => {
    const overCell = 'x'.repeat(64 * 1024 + 1);
    const read = readDatasetDocument(
      JSON.stringify({
        tableId: 't_over_cell',
        tableVersion: 1,
        binding: 'behavior',
        kind: 'set',
        values: [overCell],
      }),
    );
    expect(read.ok).toBe(false);
    if (read.ok) throw new Error('an over-bound dataset must not load');
    expect(read.refusal.code).toBe('INVALID_STRUCTURE');
    expect(read.refusal.path).toBe('$.values[0]');
    expect(read.refusal.detail).toContain('65536-byte');
  });

  it('refuses a command whose members are not the contract’s', () => {
    expect(parseDatasetCommand({ kind: 'addDatasetRow', tableId: 't_prices' })).toMatchObject({
      ok: false,
      refusal: { code: 'MALFORMED_COMMAND' },
    });
    expect(
      parseDatasetCommand({
        kind: 'setDatasetHitPolicy',
        tableId: 't_prices',
        policy: { hitPolicy: 'COLLECT' },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'MALFORMED_COMMAND' } });
    expect(
      parseDatasetCommand({
        kind: 'setDatasetCell',
        tableId: 't_prices',
        rowId: 'row_us_gold',
        columnId: 'amount',
        input: { kind: 'money', value: { minor: '1.5', currency: 'USD', scale: 2 } },
      }),
    ).toMatchObject({ ok: false, refusal: { code: 'MALFORMED_COMMAND' } });
  });
});

describe('the dataset command door', () => {
  const malformed: readonly [string, unknown][] = [
    ['a command that is not an object', 'setDatasetValues'],
    ['a command with no kind', {}],
    ['an unknown kind', { kind: 'archiveDataset' }],
    [
      'a table id that is not an identifier',
      { kind: 'removeDatasetRow', tableId: 'T Prices', rowId: 'row_a' },
    ],
    [
      'a member the command does not state',
      { kind: 'removeDatasetRow', tableId: 't_prices', rowId: 'row_a', extra: true },
    ],
    ['a row with no key', { kind: 'addDatasetRow', tableId: 't_prices', row: { rowId: 'row_a' } }],
    [
      'an empty key vector',
      { kind: 'addDatasetRow', tableId: 't_prices', row: { rowId: 'row_a', key: [] } },
    ],
    [
      'a cell whose kind is not a dataset primitive',
      {
        kind: 'setDatasetCell',
        tableId: 't_prices',
        rowId: 'row_a',
        columnId: 'amount',
        input: { kind: 'number', value: 1 },
      },
    ],
    [
      'a money cell whose minor units are not canonical text',
      {
        kind: 'setDatasetCell',
        tableId: 't_prices',
        rowId: 'row_a',
        columnId: 'amount',
        input: { kind: 'money', value: { minor: '1.5', currency: 'USD', scale: 2 } },
      },
    ],
    [
      'an outcome outside the closed set',
      {
        kind: 'addDatasetRow',
        tableId: 't_bands',
        row: { rowId: 'row_a', key: [integer(1)], outcome: 'MAYBE' },
      },
    ],
    [
      'an output member that is not an identifier',
      {
        kind: 'addDatasetRow',
        tableId: 't_prices',
        row: { rowId: 'row_a', key: [text('US'), integer(1)], output: { Amount: money('1') } },
      },
    ],
    [
      'a column with no role',
      {
        kind: 'setDatasetColumns',
        tableId: 't_prices',
        columns: [{ columnId: 'region', primitive: 'string' }],
      },
    ],
    [
      'a column primitive outside the scalar set',
      {
        kind: 'setDatasetColumns',
        tableId: 't_prices',
        columns: [{ columnId: 'region', primitive: 'record', role: 'key' }],
      },
    ],
    [
      'two columns with one id',
      {
        kind: 'setDatasetColumns',
        tableId: 't_prices',
        columns: [
          { columnId: 'region', primitive: 'string', role: 'key' },
          { columnId: 'region', primitive: 'string', role: 'output' },
        ],
      },
    ],
    ['an empty column list', { kind: 'setDatasetColumns', tableId: 't_prices', columns: [] }],
    ['an empty membership domain', { kind: 'setDatasetValues', tableId: 't_codes', values: [] }],
    [
      'a list as a membership value',
      { kind: 'setDatasetValues', tableId: 't_codes', values: [[1]] },
    ],
    [
      'a null as a membership value',
      { kind: 'setDatasetValues', tableId: 't_codes', values: [null] },
    ],
    [
      'a COLLECT policy with no cap',
      {
        kind: 'setDatasetHitPolicy',
        tableId: 't_prices',
        policy: { hitPolicy: 'COLLECT' },
      },
    ],
    [
      'a cap on a policy that states none',
      {
        kind: 'setDatasetHitPolicy',
        tableId: 't_prices',
        policy: { hitPolicy: 'FIRST', collectLimit: 10 },
      },
    ],
    [
      'a cap above the contract’s bound',
      {
        kind: 'setDatasetHitPolicy',
        tableId: 't_prices',
        policy: { hitPolicy: 'COLLECT', collectLimit: 1001 },
      },
    ],
    [
      'a range whose date does not exist',
      {
        kind: 'setDatasetEffectiveRange',
        tableId: 't_prices',
        effectiveFrom: '2026-02-30',
        effectiveTo: '2026-03-01',
      },
    ],
    [
      'a range whose date is not text',
      {
        kind: 'setDatasetEffectiveRange',
        tableId: 't_prices',
        effectiveFrom: 20260101,
        effectiveTo: '2026-03-01',
      },
    ],
    [
      'a row id that is not an identifier',
      { kind: 'removeDatasetRow', tableId: 't_prices', rowId: 'Row A' },
    ],
    [
      'a cell that is not an object',
      {
        kind: 'setDatasetCell',
        tableId: 't_prices',
        rowId: 'row_a',
        columnId: 'amount',
        input: 'USD 1.00',
      },
    ],
  ];

  it.each(malformed)('refuses %s as MALFORMED_COMMAND', (_label, command) => {
    expect(parseDatasetCommand(command)).toMatchObject({
      ok: false,
      refusal: { code: 'MALFORMED_COMMAND' },
    });
  });

  it('releases a subscription twice, and refuses to move past either end', () => {
    const store = lookupStore();
    let notified = 0;
    const release = store.subscribe(() => {
      notified += 1;
    });
    release();
    release();

    store.dispatch({
      kind: 'addDatasetRow',
      tableId: 't_prices',
      row: priceRow('row_us_gold', 'US', 1, '1250'),
    });
    expect(notified).toBe(0);

    expect(store.undo()).toMatchObject({ ok: true });
    expect(store.redo()).toMatchObject({ ok: true });
    expect(store.redo()).toMatchObject({ ok: false, reason: 'nothing_to_redo' });

    while (store.canUndo()) store.undo();
    expect(store.undo()).toMatchObject({ ok: false, reason: 'nothing_to_undo' });
    expect(store.canUndo()).toBe(false);
    expect(store.canRedo()).toBe(true);
  });

  it('serves a stable snapshot and notification detached from the store object', () => {
    const store = lookupStore();
    const { getState, subscribe } = store;
    const snapshots: DatasetState[] = [];
    const release = subscribe(() => snapshots.push(getState()));
    const opened = getState();

    expect(getState()).toBe(opened);
    expect(
      store.dispatch({
        kind: 'addDatasetRow',
        tableId: 't_prices',
        row: priceRow('row_us_gold', 'US', 1, '1250'),
      }),
    ).toMatchObject({ ok: true });

    expect(snapshots).toEqual([getState()]);
    expect(getState()).not.toBe(opened);
    release();
    expect(getState().canUndo).toBe(true);
  });

  it('refuses a candidate the dataset compiler refuses, naming its reason', () => {
    const store = lookupWithRow();
    const document = store.getState().document;
    if (document.kind !== 'lookup') throw new Error('the fixture is a lookup');
    const duplicated: AuthoredDatasetDocument = {
      ...document,
      rows: [
        ...document.rows,
        {
          rowId: 'row_duplicate',
          key: [...(document.rows[0]?.key ?? [])],
          output: { amount: { minor: '1', currency: 'USD', scale: 2 } },
        },
      ],
    };

    expect(checkDatasetCandidate(duplicated)).toMatchObject({
      ok: false,
      refusal: { code: 'DUPLICATE_KEY' },
    });
  });
});

describe('the dataset coverage gate', () => {
  it('names every dataset member the metaschema declares', () => {
    const covered = new Set(DATASET_COVERAGE.map((entry) => entry.definition));
    expect([...covered].sort()).toEqual(['column', 'document', 'money', 'quantity', 'row']);
  });

  it('names a dataset command for every author', () => {
    const kinds = new Set<string>(Object.keys(DATASET_COMMAND_KIND_SET));
    for (const entry of DATASET_COVERAGE) {
      for (const value of Object.values(entry.members)) {
        for (const author of authorsOf(value)) {
          expect(
            author === 'createDatasetTable' || kinds.has(author),
            `${entry.definition} names \`${author}\`, which is not a dataset command`,
          ).toBe(true);
        }
      }
    }
  });
});
