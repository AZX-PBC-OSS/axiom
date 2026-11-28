import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  canonicalHash,
  canonicalizeRestricted,
  evaluate,
  exportSubmission,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import { authorFlow, compileFor } from './fixture.js';
import { OVERLAY, RECORD_DATE, completeRecord } from './runtime-fixture.js';

/**
 * The authoring half of the reproduction test: author, compile, decide and export once, then
 * persist the deployment and the exported record as bytes.
 *
 * The test that calls this hands the directory to `reproduceCanonicalReport` and never passes an
 * authoring value across, so the reproduction cannot quietly read the store the document came
 * from.
 */

export interface PersistedDeployment {
  readonly artifactSha256: string;
  readonly tableSha256: string;
  readonly reportHash: string;
  readonly canonicalReport: string;
  readonly exportedRecord: string;
}

/** Writes the artifact, its pinned table, the exported record, the expected report and the pin. */
export async function persistClientDeployment(directory: string): Promise<PersistedDeployment> {
  const flow = authorFlow();
  const artifact = compileFor(flow, 'client');
  const input = { values: completeRecord(), overlay: OVERLAY };
  const environment = {
    tier: 'client' as const,
    recordDate: RECORD_DATE,
    lookup: new MemoryLookupStore([flow.table]),
  };

  const report = evaluate(artifact, input, environment);
  const exported = exportSubmission(artifact, input, environment);
  const artifactSha256 = canonicalHash(artifact);
  const tableSha256 = canonicalHash(flow.table);
  const canonicalReport = canonicalizeRestricted(report);
  const exportedRecord = canonicalizeRestricted(exported);

  await writeFile(
    path.join(directory, 'artifact.canonical.json'),
    canonicalizeRestricted(artifact),
    'utf8',
  );
  await writeFile(
    path.join(directory, 'table.canonical.json'),
    canonicalizeRestricted(flow.table),
    'utf8',
  );
  await writeFile(path.join(directory, 'record.canonical.json'), exportedRecord, 'utf8');
  await writeFile(path.join(directory, 'report.canonical.json'), canonicalReport, 'utf8');
  await writeFile(
    path.join(directory, 'pin.json'),
    `${JSON.stringify({ artifactSha256, tableSha256, reportHash: report.reportHash }, null, 2)}\n`,
    'utf8',
  );

  return {
    artifactSha256,
    tableSha256,
    reportHash: report.reportHash,
    canonicalReport,
    exportedRecord,
  };
}
