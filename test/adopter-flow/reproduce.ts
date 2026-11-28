import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  canonicalHash,
  canonicalizeRestricted,
  evaluate,
  parseRestrictedJson,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import {
  OVERLAY,
  RECORD_DATE,
  asCompiledSchema,
  asLookupTable,
  asPin,
  asValues,
} from './runtime-fixture.js';

/**
 * Replays one persisted client decision.
 *
 * This module imports the runtime and `node:fs` only: no authoring store, no compiler, no schema
 * source. It reads the admitted artifact, the table bytes it pins and the exported record from a
 * directory, verifies both digests, evaluates the record offline and returns the canonical report
 * bytes the artifact produces.
 */

export interface ReproducedReport {
  readonly artifactSha256: string;
  readonly tableSha256: string;
  readonly reportHash: string;
  readonly canonicalReport: string;
}

async function readJson(directory: string, name: string): Promise<unknown> {
  return parseRestrictedJson(await readFile(path.join(directory, name), 'utf8'));
}

/** Evaluates the persisted deployment and record, or refuses a file that does not fit its pin. */
export async function reproduceCanonicalReport(directory: string): Promise<ReproducedReport> {
  const pin = asPin(await readJson(directory, 'pin.json'), 'pin.json');
  const artifact = asCompiledSchema(
    await readJson(directory, 'artifact.canonical.json'),
    'artifact.canonical.json',
  );
  const table = asLookupTable(
    await readJson(directory, 'table.canonical.json'),
    'table.canonical.json',
  );
  const record = asValues(
    await readJson(directory, 'record.canonical.json'),
    'record.canonical.json',
  );

  if (pin.reportHash === undefined) throw new Error('pin.json states no report digest');

  // The bytes the report is reproduced from are the bytes the deployment filed, not a file that
  // happens to sit at the same path.
  const artifactSha256 = canonicalHash(artifact);
  if (artifactSha256 !== pin.artifactSha256) {
    throw new Error(
      `artifact.canonical.json hashes to ${artifactSha256}, not the filed ${pin.artifactSha256}`,
    );
  }
  const tableSha256 = canonicalHash(table);
  if (tableSha256 !== pin.tableSha256) {
    throw new Error(
      `table.canonical.json hashes to ${tableSha256}, not the filed ${pin.tableSha256}`,
    );
  }

  const report = evaluate(
    artifact,
    { values: record, overlay: OVERLAY },
    {
      tier: 'client',
      recordDate: RECORD_DATE,
      lookup: new MemoryLookupStore([table]),
    },
  );

  return {
    artifactSha256,
    tableSha256,
    reportHash: report.reportHash,
    canonicalReport: canonicalizeRestricted(report),
  };
}
