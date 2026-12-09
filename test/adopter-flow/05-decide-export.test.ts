import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  canonicalizeRestricted,
  exportSubmission,
  submissionVerdict,
} from '@azx-pbc/axiom-runtime';
import type {
  EvaluationEnv,
  EvaluationEnvDocument,
  EvaluationInput,
  SubmissionAuthority,
} from '@azx-pbc/axiom-runtime';
import { MemoryLookupStore } from '@azx-pbc/axiom-runtime/lookup';
import {
  EXCLUDED_SENTINEL,
  OVERLAY,
  RECORD_DATE,
  WITHHELD_SENTINEL,
  completeRecord,
  incompleteRecord,
} from './runtime-fixture.js';
import { authorFlow, compileFor, removeScratch, scratchDirectory } from './fixture.js';

const directories: string[] = [];

afterAll(async () => {
  await removeScratch(directories);
});

/** The client deployment one decision reads: compiled artifact, table store and record date. */
function deployment() {
  const flow = authorFlow();
  const artifact = compileFor(flow, 'client');
  const lookup = new MemoryLookupStore([flow.table]);
  // The submission door separates the wire facts (its `env`) from the host's behaviour (its
  // `authority`), because a forwarded body cannot carry a live port. `evaluate` and
  // `exportSubmission` take the assembled environment directly.
  const environment: EvaluationEnvDocument = { tier: 'client', recordDate: RECORD_DATE };
  const authority: SubmissionAuthority = { lookup };
  const runtimeEnvironment: EvaluationEnv = { ...environment, lookup };
  return { flow, artifact, environment, authority, runtimeEnvironment };
}

/**
 * The stance this suite states: it builds the record and its access answer itself, so the body
 * carries host-only members (`overlay`, `redacted`, `sessionWrites`) the untrusted default
 * refuses. A request forwarded from a principal keeps that default.
 */
const TRUSTED_HOST = {
  kind: 'trusted-host',
  reason: 'a stored record the suite constructed',
} as const;

describe('decide and export', () => {
  it('is SUBMIT for a complete record, and the projection withholds the write_only and excluded values', async () => {
    const directory = await scratchDirectory('decide-submit');
    directories.push(directory);

    const { artifact, environment, authority, runtimeEnvironment } = deployment();
    const record = completeRecord();
    const input: EvaluationInput = { values: record, overlay: OVERLAY };
    const verdict = submissionVerdict(artifact, input, environment, authority, TRUSTED_HOST);

    expect(verdict.outcome).toBe('SUBMIT');
    if (verdict.outcome !== 'SUBMIT') return;
    // A server-tier decision remains, which is a handoff rather than a block.
    expect(verdict.deferred).toBe(true);

    // The hydrated write_only value and the hidden `onHide: "exclude"` value do not travel in
    // the projection; both are still in the record the caller submitted.
    expect(verdict.values).not.toHaveProperty('f_secret');
    expect(verdict.values).not.toHaveProperty('f_legacy_note');
    expect(record).toHaveProperty('f_secret', WITHHELD_SENTINEL);
    expect(record).toHaveProperty('f_legacy_note', EXCLUDED_SENTINEL);
    expect(verdict.values['f_total']).toBe('30');
    expect(verdict.values['f_band']).toBe('HIGH');

    // The export door derives the same projection from the same snapshot.
    const exported = exportSubmission(artifact, input, runtimeEnvironment);
    expect(canonicalizeRestricted(exported)).toBe(canonicalizeRestricted(verdict.values));
    expect(exported).not.toHaveProperty('f_secret');
    expect(exported).not.toHaveProperty('f_legacy_note');

    // A value this session wrote is one a write_only field may export; the omission above is
    // the access answer, not a blanket drop of the declaration.
    const written = submissionVerdict(
      artifact,
      { values: record, overlay: OVERLAY, sessionWrites: [{ fieldId: 'f_secret' }] },
      environment,
      authority,
      TRUSTED_HOST,
    );
    expect(written.outcome).toBe('SUBMIT');
    if (written.outcome === 'SUBMIT') {
      expect(written.values).toHaveProperty('f_secret', WITHHELD_SENTINEL);
    }

    await writeFile(
      path.join(directory, 'submission.export.canonical.json'),
      canonicalizeRestricted(exported),
      'utf8',
    );
    await writeFile(
      path.join(directory, 'submission.record.canonical.json'),
      canonicalizeRestricted(record),
      'utf8',
    );
  });

  it('is BLOCKED for an incomplete row, naming the field and the row', async () => {
    const directory = await scratchDirectory('decide-blocked');
    directories.push(directory);

    const { artifact, environment, authority } = deployment();
    const verdict = submissionVerdict(
      artifact,
      { values: incompleteRecord(), overlay: OVERLAY },
      environment,
      authority,
      TRUSTED_HOST,
    );

    expect(verdict.outcome).toBe('BLOCKED');
    if (verdict.outcome !== 'BLOCKED') return;
    expect(verdict.form.blockers).toEqual([
      { kind: 'required', fieldId: 'f_qty', rowKey: 'A', rowName: 'A' },
    ]);

    await writeFile(
      path.join(directory, 'blockers.canonical.json'),
      canonicalizeRestricted(verdict.form.blockers),
      'utf8',
    );
  });

  it('submits a redacted required value as a server handoff, never guessing it missing', async () => {
    const directory = await scratchDirectory('decide-undetermined');
    directories.push(directory);

    const { artifact, environment, authority } = deployment();
    const verdict = submissionVerdict(
      artifact,
      {
        values: completeRecord(),
        overlay: OVERLAY,
        redacted: [{ fieldId: 'f_case_ref' }],
      },
      environment,
      authority,
      TRUSTED_HOST,
    );

    // The server holds the value, so the requirement is enforced there: the device submits the
    // record with a stated handoff and no open question (`ACCESS-3.1.2`).
    expect(verdict.outcome).toBe('SUBMIT');
    if (verdict.outcome !== 'SUBMIT') return;
    expect(verdict.deferred).toBe(true);
    expect(verdict.form.hasDeferredChecks).toBe(true);
    expect(verdict.form.undeterminedChecks).toEqual([]);
    expect(
      verdict.form.fields.find((field) => field.fieldId === 'f_case_ref')?.missingRequired,
    ).toBe('deferred');

    await writeFile(
      path.join(directory, 'deferred.canonical.json'),
      canonicalizeRestricted({ deferred: verdict.deferred }),
      'utf8',
    );
  });
});
