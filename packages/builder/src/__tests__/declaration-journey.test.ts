import { describe, expect, it } from 'vitest';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import type { CompiledDataset } from '@azx-pbc/axiom-compiler';
import { evaluate } from '@azx-pbc/axiom-runtime';
import type { DatasetColumn, EvaluationReport } from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import {
  createAuthoringStore,
  createDatasetStore,
  createDatasetTable,
  createEmptySchema,
  serializeDocument,
} from '../index.js';
import type { AuthoringCommand, DatasetCellInput, DatasetCommand } from '../index.js';

/**
 * The declaration surface, from an author's command to the value the engine reads.
 *
 * `declaration-domains.test.ts` proves the commands accept the domain members. This case proves
 * the other half: a document authored *only* through the public commands — a dataset table with a
 * money output and a quantity output, two context roots, a pinned table and two computed rules —
 * serialises, compiles with the declaration the dataset compiler itself produced, and evaluates to
 * the values those commands wrote.
 *
 * The chain is deliberately the longest one a host takes: `serializeDocument` → `compileDataset`
 * (the compiler's install door) → `compile` with that declaration → `evaluate` with a
 * `MemoryLookupStore` holding the same document. A test that stopped at the JSON round trip would
 * prove the store can write bytes; this one proves the engine reads them.
 */

const STOCK_COLUMNS: readonly DatasetColumn[] = [
  { columnId: 'item', primitive: 'string', role: 'key' },
  { columnId: 'price', primitive: 'money', role: 'output' },
  { columnId: 'mass', primitive: 'quantity', role: 'output', units: ['kg'], scale: 2 },
];

const QUOTE_TOTAL = { minor: '250000', currency: 'AUD', scale: 2 } as const;
const LOAD_LIMIT = { value: '10', unit: 'kg' } as const;

function money(minor: string): DatasetCellInput {
  return { kind: 'money', value: { minor, currency: 'AUD', scale: 2 } };
}

function quantity(value: string, unit = 'kg'): DatasetCellInput {
  return { kind: 'quantity', value: { value, unit } };
}

function refuse(message: string): never {
  throw new Error(message);
}

/** A store whose every dispatch must commit, so a refused step names itself. */
function schemaStore(): ReturnType<typeof createAuthoringStore> {
  const store = createAuthoringStore(
    createEmptySchema({ schemaId: 's_declaration_journey', defaultLocale: 'en' }),
  );
  return store;
}

function commit(store: ReturnType<typeof createAuthoringStore>, command: AuthoringCommand): void {
  const outcome = store.dispatch(command);
  if (!outcome.ok) {
    refuse(`${command.kind} was refused at ${outcome.refusal.path}: ${outcome.refusal.detail}`);
  }
}

function commitDataset(
  store: ReturnType<typeof createDatasetStore>,
  command: DatasetCommand,
): void {
  const outcome = store.dispatch(command);
  if (!outcome.ok) {
    refuse(`${command.kind} was refused at ${outcome.refusal.path}: ${outcome.refusal.detail}`);
  }
}

/** The authored schema, every member written through a command. */
function authoredSchema(): ReturnType<typeof createAuthoringStore> {
  const store = schemaStore();
  const commands: readonly AuthoringCommand[] = [
    {
      kind: 'addField',
      field: { fieldId: 'f_item', label: 'Item', primitive: 'string', control: 'text' },
    },
    {
      kind: 'addField',
      field: {
        fieldId: 'f_mass',
        label: 'Mass',
        primitive: 'quantity',
        control: 'quantity',
        units: ['kg'],
        scale: 2,
      },
    },
    {
      kind: 'addField',
      field: {
        fieldId: 'f_budget',
        label: 'Budget',
        primitive: 'money',
        control: 'money',
        currency: 'AUD',
        scale: 2,
      },
    },
    { kind: 'pinDataset', tableId: 't_stock', tableVersion: 1 },
    {
      kind: 'setContextRoot',
      root: { path: 'quote_total', primitive: 'money', currency: 'AUD', scale: 2 },
    },
    {
      kind: 'setContextRoot',
      root: { path: 'load_limit', primitive: 'quantity', units: ['kg', 'lb'], scale: 2 },
    },
    {
      kind: 'addRule',
      rule: {
        ruleId: 'r_mass',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_mass',
        expression: { mode: 'advanced', source: 'lookup(t_stock, [f_item]).mass' },
      },
    },
    {
      kind: 'addRule',
      rule: {
        ruleId: 'r_budget',
        kind: 'compute',
        scope: 'field',
        fieldId: 'f_budget',
        expression: { mode: 'advanced', source: 'context.quote_total' },
      },
    },
  ];
  for (const command of commands) commit(store, command);
  return store;
}

/** The authored table: columns, one row, then one money cell and one quantity cell rewritten. */
function authoredTable(): ReturnType<typeof createDatasetStore> {
  const store = createDatasetStore(
    createDatasetTable({
      tableId: 't_stock',
      tableVersion: 1,
      kind: 'lookup',
      binding: 'behavior',
      hitPolicy: 'UNIQUE',
    }),
  );
  commitDataset(store, {
    kind: 'setDatasetColumns',
    tableId: 't_stock',
    columns: STOCK_COLUMNS,
  });
  commitDataset(store, {
    kind: 'addDatasetRow',
    tableId: 't_stock',
    row: {
      rowId: 'row_widget',
      key: [{ kind: 'string', value: 'widget' }],
      output: { price: money('1250'), mass: quantity('12.5') },
    },
  });
  // A cell write, not just a row add: the engine must read the value the cell command wrote.
  commitDataset(store, {
    kind: 'setDatasetCell',
    tableId: 't_stock',
    rowId: 'row_widget',
    columnId: 'price',
    input: money('1400'),
  });
  commitDataset(store, {
    kind: 'setDatasetCell',
    tableId: 't_stock',
    rowId: 'row_widget',
    columnId: 'mass',
    input: quantity('14.25'),
  });
  return store;
}

/** The schema compiled against the declaration the dataset compiler produced from the table. */
function compiledJourney(): {
  readonly compiled: Extract<ReturnType<typeof compile>, { readonly ok: true }>;
  readonly dataset: CompiledDataset;
} {
  const table = authoredTable();
  const datasetText = serializeDocument(table.getState().document);
  const dataset = compileDataset({ format: 'json', text: datasetText });
  if (!dataset.ok) {
    refuse(
      `the authored table did not compile: ${dataset.diagnostics
        .map((entry) => `${entry.code} at ${entry.path} — ${entry.detail}`)
        .join('; ')}`,
    );
  }
  const schema = authoredSchema();
  // The store compiles its own draft without the host's tables, so the one diagnostic it can
  // state is that the pinned table's declaration has not been supplied yet. Supplying the
  // declaration the dataset compiler produced is what clears it, and that is the build's job.
  expect(schema.getState().diagnostics.map((entry) => entry.code)).toEqual([
    'DATASET_DECLARATION_MISSING',
  ]);
  const compiled = compile(serializeDocument(schema.getState().document), {
    datasets: [dataset.dataset.declaration],
  });
  if (!compiled.ok) {
    refuse(
      `the authored schema did not compile: ${compiled.diagnostics
        .map((entry) => `${entry.code} at ${entry.path} — ${entry.detail}`)
        .join('; ')}`,
    );
  }
  return { compiled, dataset: dataset.dataset };
}

function evaluateJourney(
  compiled: Extract<ReturnType<typeof compile>, { readonly ok: true }>,
  dataset: CompiledDataset,
): EvaluationReport {
  return evaluate(
    compiled.schema,
    {
      values: { f_item: 'widget' },
      context: { quote_total: QUOTE_TOTAL, load_limit: LOAD_LIMIT },
    },
    { tier: 'client', lookup: new MemoryLookupStore([dataset.document]) },
  );
}

describe('a document authored only through the commands reaches the engine', () => {
  it('compiles with the declaration the dataset compiler produced from the store', () => {
    const { compiled, dataset } = compiledJourney();

    expect(compiled.schema.datasets).toEqual([
      {
        tableId: 't_stock',
        tableVersion: 1,
        sha256: dataset.declaration.sha256,
      },
    ]);
    expect(compiled.schema.context?.roots).toEqual([
      { path: 'quote_total', primitive: 'money', currency: 'AUD', scale: 2 },
      { path: 'load_limit', primitive: 'quantity', units: ['kg', 'lb'], scale: 2 },
    ]);
  });

  it('evaluates the quantity column the lookup reads and the money context root the compute reads', () => {
    const { compiled, dataset } = compiledJourney();
    const report = evaluateJourney(compiled, dataset);

    expect(report.diagnostics).toEqual([]);
    expect(report.lookups).toEqual([
      {
        tableId: 't_stock',
        tableVersion: 1,
        tableSha256: dataset.declaration.sha256,
        key: ['widget'],
        hit: true,
        matchedRowId: 'row_widget',
      },
    ]);

    const mass = report.rules.find((rule) => rule.ruleId === 'r_mass');
    expect(mass?.status).toBe('PASS');
    expect(mass?.value).toEqual({ value: '14.25', unit: 'kg' });

    const budget = report.rules.find((rule) => rule.ruleId === 'r_budget');
    expect(budget?.status).toBe('PASS');
    expect(budget?.value).toEqual(QUOTE_TOTAL);
  });
});

describe('a quantity cell is written against its column’s declared domain', () => {
  function tableWithColumns(): ReturnType<typeof createDatasetStore> {
    const store = createDatasetStore(
      createDatasetTable({
        tableId: 't_stock',
        tableVersion: 1,
        kind: 'lookup',
        binding: 'behavior',
        hitPolicy: 'UNIQUE',
      }),
    );
    commitDataset(store, {
      kind: 'setDatasetColumns',
      tableId: 't_stock',
      columns: STOCK_COLUMNS,
    });
    commitDataset(store, {
      kind: 'addDatasetRow',
      tableId: 't_stock',
      row: {
        rowId: 'row_widget',
        key: [{ kind: 'string', value: 'widget' }],
        output: { price: money('1250'), mass: quantity('12.5') },
      },
    });
    return store;
  }

  it('refuses a unit outside the column’s unit domain, naming the column', () => {
    const store = tableWithColumns();
    const outcome = store.dispatch({
      kind: 'setDatasetCell',
      tableId: 't_stock',
      rowId: 'row_widget',
      columnId: 'mass',
      input: quantity('12.5', 'lb'),
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.refusal.code).toBe('INVALID_CELL');
    expect(outcome.refusal.detail).toContain('not one of the declared units kg');
    expect(outcome.refusal.column).toBe('mass');
  });

  it('refuses more fractional digits than the column admits', () => {
    const store = tableWithColumns();
    const outcome = store.dispatch({
      kind: 'setDatasetCell',
      tableId: 't_stock',
      rowId: 'row_widget',
      columnId: 'mass',
      input: quantity('12.345'),
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.refusal.code).toBe('INVALID_CELL');
    expect(outcome.refusal.detail).toContain('3 fractional digits');
    expect(outcome.refusal.column).toBe('mass');
  });
});
