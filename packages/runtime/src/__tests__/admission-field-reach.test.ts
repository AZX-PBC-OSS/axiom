import { describe, expect, it } from 'vitest';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { canonicalHash, evaluate } from '@azx-pbc/axiom-runtime';
import { admitOfflineArtifact } from '@azx-pbc/axiom-runtime/cache';
import type { CompiledSchema, ExprNode, LookupTableDocument } from '@azx-pbc/axiom-runtime';

/**
 * The tables a device must hold are the tables the artifact's own expressions read.
 *
 * `admitOfflineArtifact`'s `requiredPins` keeps only the pins `readableTables` finds, and
 * `readableTables` walks `artifact.rules` and nothing else. A declared field's own expressions
 * (`rowsFrom`, an option's `availableWhen`, a derived writer) are device-side in both tiers, so
 * the compiler pins their tables into the artifact; admission then drops those pins and answers
 * `admitted` for a device that holds none of them.
 *
 * The artifact below is the shape the compiler emits for a `rowsFrom` count: the pin is on the
 * artifact, the only read of it is the field declaration, and no rule names it. Admission is
 * asked whether a device holding no tables at all may evaluate it.
 */
const CODES: LookupTableDocument = {
  tableId: 't_codes',
  tableVersion: 1,
  binding: 'behavior',
  kind: 'set',
  values: ['A', 'B'],
};

/** `if(in_set(t_codes, f_row_key), 1, 0)`: the row count, read off the table. */
const ROWS_FROM: ExprNode = {
  kind: 'if',
  args: [
    {
      kind: 'call',
      op: 'in_set',
      args: [
        { kind: 'path', path: 't_codes' },
        { kind: 'path', path: 'f_row_key' },
      ],
    },
    { kind: 'literal', domain: 'integer', value: 1 },
    { kind: 'literal', domain: 'integer', value: 0 },
  ],
};

const ARTIFACT: CompiledSchema = {
  schemaId: 's_rows_from_pin',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [{ fieldId: 'f_row_key', primitive: 'string', control: 'text' }],
      rowsFrom: ROWS_FROM,
      rowsFromSource: 'if(in_set(t_codes, f_row_key), 1, 0)',
    },
  ],
  datasets: [{ tableId: 't_codes', tableVersion: 1, sha256: canonicalHash(CODES) }],
  messages: {},
};

describe('a table reached only by a field declaration is still a device requirement', () => {
  it('refuses admission when the device holds none of the tables the artifact reads', () => {
    const admission = admitOfflineArtifact({
      artifact: ARTIFACT,
      expectedSha256: canonicalHash(ARTIFACT),
      tables: [],
      recordDate: '2026-05-01',
    });
    expect(admission).toMatchObject({
      kind: 'refused',
      reason: 'table_missing',
      missing: [{ artifactId: 't_codes', artifactVersion: 1, sha256: canonicalHash(CODES) }],
      stale: [],
    });
  });

  it('refuses no_record_date when no table copy and no record date are supplied', () => {
    const admission = admitOfflineArtifact({
      artifact: ARTIFACT,
      expectedSha256: canonicalHash(ARTIFACT),
      tables: [],
      recordDate: undefined,
    });
    expect(admission).toEqual({
      kind: 'refused',
      reason: 'no_record_date',
      tables: ['t_codes'],
    });
  });

  it('requires field-read tables on client-tier artifacts and admits once held', () => {
    const clientArtifact: CompiledSchema = { ...ARTIFACT, target: 'client' };
    const missing = admitOfflineArtifact({
      artifact: clientArtifact,
      expectedSha256: canonicalHash(clientArtifact),
      tables: [],
      recordDate: '2026-05-01',
    });
    expect(missing).toMatchObject({ kind: 'refused', reason: 'table_missing' });
    const admitted = admitOfflineArtifact({
      artifact: clientArtifact,
      expectedSha256: canonicalHash(clientArtifact),
      tables: [CODES],
      recordDate: undefined,
    });
    expect(admitted).toEqual({ kind: 'admitted' });
  });
});

describe('what an admitted device actually decides', () => {
  it('decides a record without naming the table it does not hold', () => {
    // What the consequence of the drop is, stated so the fix pass can see it: a device admitted
    // without `t_codes` evaluates, resolves nothing, and reports nothing. The `rowsFrom` count
    // this field declares is computed by the session's `rowCounts()`
    // (`eval/rule/runner.ts`), and an undetermined count states no `rowCount` blocker
    // (`eval/state/readiness.ts` blocks only on `mismatch` and `refused`), so the declared
    // cardinality is silently unenforced rather than refused.
    const report = evaluate(
      ARTIFACT,
      { values: { f_rows: [] } },
      { tier: 'client', lookup: new MemoryLookupStore([]) },
    );
    expect({
      status: report.status,
      lookups: report.lookups,
      diagnostics: report.diagnostics,
    }).toEqual({ status: 'PASS', lookups: [], diagnostics: [] });
  });
});
