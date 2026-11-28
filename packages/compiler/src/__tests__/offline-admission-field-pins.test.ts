import { describe, expect, it } from 'vitest';
import { canonicalHash } from '@azx-pbc/axiom-runtime';
import { admitOfflineArtifact } from '@azx-pbc/axiom-runtime/cache';
import { compile, compileDataset } from '@azx-pbc/axiom-compiler';
import type { CompiledDatasetDeclaration } from '@azx-pbc/axiom-compiler';

/**
 * One artifact, two readings of its `datasets` pins.
 *
 * A table reached only by a declared field's own expression — an array's `rowsFrom` count, a
 * declared option's `availableWhen` — is part of the artifact's reachability: `compile` pins it
 * (`compile/datasets.ts` `fieldTables`, "A declared field's own expressions are device-side in
 * both tiers, so their tables are kept either way"), and the submission door refuses an
 * expression that reads a table the artifact does not declare (`eval/submission/datasets.ts`
 * walks `declaredFieldExpressions`).
 *
 * `admitOfflineArtifact` is the other reading: its `requiredPins` keeps only the tables
 * `readableTables` sees, which walks rules and never a field declaration, so the same pin is
 * dropped from the set the device must hold. These cases compile the documents, prove the pins
 * are in the artifact, and ask admission which tables a device must install.
 */

/** One compiled set-table declaration for `tableId` at `tableVersion`. */
function setAt(tableId: string, tableVersion: number): CompiledDatasetDeclaration {
  const compiled = compileDataset({
    format: 'json',
    text: JSON.stringify({
      tableId,
      tableVersion,
      binding: 'behavior',
      kind: 'set',
      values: ['A', 'B'],
    }),
  });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  return compiled.dataset.declaration;
}

const codes = setAt('t_codes', 1);
const states = setAt('t_states', 1);

/**
 * A document whose only dataset read is an array's `rowsFrom` count: no rule names the table, so
 * a rule-only reachability walk sees nothing.
 */
function rowsFromDocument(): Record<string, unknown> {
  return {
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
}

describe("the dataset pins a device must hold are the pins the artifact's expressions need", () => {
  const result = compile(JSON.stringify(rowsFromDocument()), { datasets: [codes] });

  it('pins the table a declared field expression reads', () => {
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(result.schema.datasets).toEqual([
      { tableId: 't_codes', tableVersion: 1, sha256: codes.sha256 },
    ]);
  });

  it('refuses to admit an offline device that holds none of them', () => {
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    const admission = admitOfflineArtifact({
      artifact: result.schema,
      expectedSha256: canonicalHash(result.schema),
      tables: [],
      recordDate: '2026-05-01',
    });
    expect(admission).toMatchObject({ kind: 'refused', reason: 'table_missing' });
  });

  it('names the field-read table beside the rule-read one in the refusal', () => {
    // The realistic shape: an artifact with rules, one of which reads its own table. Admission
    // refuses over the rule's table and stays silent about the field's, so a device that installs
    // one table is admitted while a declared expression still reads the other.
    const document = {
      ...rowsFromDocument(),
      datasets: [
        { tableId: 't_codes', tableVersion: 1 },
        { tableId: 't_states', tableVersion: 1 },
      ],
      rules: [
        {
          ruleId: 'r_state',
          kind: 'validate',
          scope: 'field',
          fieldId: 'f_code',
          severity: 'block',
          evaluateOn: 'client',
          messageKey: 'validate.code',
          expr: 'in_set(t_states, f_code)',
        },
      ],
    };
    const mixed = compile(JSON.stringify(document), { datasets: [codes, states] });
    if (!mixed.ok) throw new Error(JSON.stringify(mixed.diagnostics));
    expect(mixed.schema.datasets?.map((pin) => pin.tableId)).toEqual(['t_codes', 't_states']);
    const admission = admitOfflineArtifact({
      artifact: mixed.schema,
      expectedSha256: canonicalHash(mixed.schema),
      tables: [],
      recordDate: '2026-05-01',
    });
    if (admission.kind !== 'refused' || admission.reason !== 'table_missing') {
      throw new Error(`expected a table refusal, received ${JSON.stringify(admission)}`);
    }
    expect(admission.missing.map((entry) => entry.artifactId)).toEqual(['t_codes', 't_states']);
  });
});
