import { createDatasetStore } from '@azx-pbc/axiom-builder';
import type { AuthoredDatasetDocument, DatasetStore } from '@azx-pbc/axiom-builder';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import type { LookupTableDocument } from '@azx-pbc/axiom-runtime';

/**
 * The tables the Studio's host serves.
 *
 * A schema's `datasetRef` names an id and a version; the columns, kind and rows a rule is checked
 * against live in the table's own document. The Studio therefore holds the stores an author would
 * edit and hands them to every build, preview and diff — one host decision, read through the same
 * `DatasetInput` surface the builder publishes.
 *
 * The rate table is a lookup: one key column and one output, so a rule can read it and the
 * publish gate can pin it.
 */

/** The table a lookup fixture pins and reads. */
export const REGION_RATE_TABLE: AuthoredDatasetDocument = {
  tableId: 't_region_rate',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'lookup',
  hitPolicy: 'UNIQUE',
  columns: [
    { columnId: 'region', primitive: 'string', role: 'key' },
    { columnId: 'rate', primitive: 'integer', role: 'output' },
  ],
  rows: [
    { rowId: 'row_metro', key: ['metro'], output: { rate: 12 } },
    { rowId: 'row_regional', key: ['regional'], output: { rate: 8 } },
    { rowId: 'row_remote', key: ['remote'], output: { rate: -1 } },
  ],
};

/** The store editing the rate table, with the attribution the Studio's other stores use. */
export const REGION_RATE_STORE: DatasetStore = createDatasetStore(REGION_RATE_TABLE);

/** Every table this host serves, in the shape a build, preview or diff reads. */
export const STUDIO_TABLES: readonly DatasetStore[] = [REGION_RATE_STORE];

/** The same table as the evaluation layer installs it. */
export const STUDIO_TABLE_DOCUMENTS: readonly LookupTableDocument[] = [REGION_RATE_TABLE];

/** The lookup port a capture, a replay or a verification resolves a table through. */
export const STUDIO_LOOKUP = new MemoryLookupStore(STUDIO_TABLE_DOCUMENTS);
