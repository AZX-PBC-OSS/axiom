import { describe, expect, it } from 'vitest';
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore, toProvenance } from '@azx-pbc/axiom-runtime/lookup';
import type { LookupTableDocument } from '@azx-pbc/axiom-runtime/lookup';

/**
 * The written contract for set provenance (`spec/semantics/datasets-v1.md`).
 *
 * The store is the runtime's one resolution door, so an answer here is the answer a rule reads
 * and the provenance a report records.
 */

const members: LookupTableDocument = {
  tableId: 't_codes',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: ['alpha', 'beta'],
};

describe('dataset clauses', () => {
  it('[DATA-4.1.5] a set test records the tested value as a one-entry key and no row id', () => {
    const store = new MemoryLookupStore([members]);
    const hit = store.contains('t_codes', 'alpha');
    expect(toProvenance(hit)).toEqual({
      tableId: 't_codes',
      tableVersion: 1,
      tableSha256: canonicalHash(members),
      key: ['alpha'],
      hit: true,
      matchedRowId: null,
    });

    const miss = store.contains('t_codes', 'gamma');
    expect(toProvenance(miss)).toMatchObject({
      key: ['gamma'],
      hit: false,
      matchedRowId: null,
    });
  });

  it('[DATA-4.1.2] tableSha256 is the restricted-JCS SHA-256 of the resolved document', () => {
    const store = new MemoryLookupStore([members]);
    const resolution = store.contains('t_codes', 'alpha');
    if (resolution.outcome === 'STALE') throw new Error(resolution.reason);
    expect(resolution.table.tableSha256).toBe(canonicalHash(members));
  });
});
