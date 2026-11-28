// @vitest-environment jsdom
import { admitFixture, FIXTURES } from '@azx-pbc/example-shared/fixtures';
import { afterEach, describe, expect, it } from 'vitest';
import { clearDraft, writeDraft } from '../../draft';
import { queueLineText, submissionValuesOf } from '../receipt';
import { QUEUED_SUBMISSION_VERSION } from '../types';
import type { QueuedSubmission } from '../types';

const NAME = 'request-info';

function reportVersion(): { readonly schemaId: string; readonly schemaVersion: number } {
  const source = FIXTURES.find((fixture) => fixture.name === NAME);
  if (source === undefined) throw new Error('the request-info fixture is not in the corpus');
  const admitted = admitFixture(source);
  if (admitted.kind !== 'ready') throw new Error('the request-info artifact was not admitted');
  return {
    schemaId: admitted.artifact.schemaId,
    schemaVersion: admitted.artifact.schemaVersion,
  };
}

function queued(overrides: Partial<QueuedSubmission> = {}): QueuedSubmission {
  return {
    payloadVersion: QUEUED_SUBMISSION_VERSION,
    clientId: 'client-1',
    fixture: NAME,
    schemaId: reportVersion().schemaId,
    artifactVersion: reportVersion().schemaVersion,
    principal: 'default',
    values: {},
    signatureFieldId: null,
    reportHash: 'hash',
    reportText: '{}',
    queuedAt: '2026-09-12T10:00:00.000Z',
    status: 'queued',
    attempts: 0,
    nextAttemptAt: null,
    claimToken: null,
    claimedAt: null,
    failure: null,
    ...overrides,
  };
}

afterEach(() => {
  clearDraft(NAME);
  window.localStorage.clear();
});

describe('the record the queue sends', () => {
  it('uses the bundled seed when the reader never edited the form', () => {
    const { schemaId, schemaVersion } = reportVersion();
    const values = submissionValuesOf(NAME, schemaId, schemaVersion);
    expect(values).toBeDefined();
    expect(values?.schemaId).toBe(schemaId);
    expect(values?.artifactVersion).toBe(schemaVersion);
    expect(values?.values['f_response_ref']).toBe('resp-4411');
    // The record carries a signature, so the flush knows it must ask the signer first.
    expect(values?.signatureFieldId).toBe('f_signature');
  });

  it("uses the draft the device kept under the report's version", () => {
    const { schemaId, schemaVersion } = reportVersion();
    writeDraft(NAME, {
      schemaId,
      schemaVersion,
      values: { f_response_ref: 'edited-on-device' },
      rowKeys: {},
    });
    expect(submissionValuesOf(NAME, schemaId, schemaVersion)?.values['f_response_ref']).toBe(
      'edited-on-device',
    );
  });

  it('does not adopt a draft recorded under another version', () => {
    const { schemaId, schemaVersion } = reportVersion();
    writeDraft(NAME, {
      schemaId,
      schemaVersion: schemaVersion + 1,
      values: { f_response_ref: 'stale-version' },
      rowKeys: {},
    });
    expect(submissionValuesOf(NAME, schemaId, schemaVersion)?.values['f_response_ref']).toBe(
      'resp-4411',
    );
  });
});

describe('the receipt queue line', () => {
  it.each([
    [queued(), false, 'The submission will be sent when the connection returns.'],
    [queued({ status: 'claimed' }), true, 'Sending the submission to the server…'],
    [
      queued({ nextAttemptAt: '2026-09-12T10:00:01.000Z' }),
      true,
      'The connection was interrupted. The submission will be retried.',
    ],
    [
      queued({ status: 'failed', failure: 'The server refused this submission.' }),
      true,
      'The server refused this submission.',
    ],
  ] as const)('states the queue state honestly', (record, online, expected) => {
    expect(queueLineText(record, online)).toBe(expected);
  });
});
