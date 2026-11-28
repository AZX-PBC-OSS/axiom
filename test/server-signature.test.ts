import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  parseRestrictedJson,
  signatureBinding,
  toWireValue,
  wireDeclarationOf,
} from '@azx-pbc/axiom-runtime';
import type { CompiledField, CompiledSchema, CoveredValue } from '@azx-pbc/axiom-runtime';
import { createServedServer } from '../examples/web/server.js';
import type { RunningServer } from '../examples/web/server.js';

/**
 * The signer attests the record this process holds, not the one the device says it holds.
 *
 * A signature binds what its signer was shown. Here the signer is the server, and every declared
 * covered target must be readable, visible and present on the held record; an absent or hidden
 * covered target is refused by name rather than narrowed. A device may neither add a target the
 * server never held nor shrink the covered set by sending fewer values: the first is refused, the
 * second changes nothing.
 */

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '..');
const SERVERS: RunningServer[] = [];
const DIRECTORIES: string[] = [];

afterEach(async () => {
  while (SERVERS.length > 0) await SERVERS.pop()?.close();
  while (DIRECTORIES.length > 0) {
    const directory = DIRECTORIES.pop();
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  }
});

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCompiledSchema(value: unknown): value is CompiledSchema {
  return (
    isRecord(value) &&
    typeof value['schemaId'] === 'string' &&
    typeof value['schemaVersion'] === 'number' &&
    Array.isArray(value['fields'])
  );
}

function declarationOf(fields: readonly CompiledField[], fieldId: string): CompiledField {
  for (const field of fields) {
    if (field.fieldId === fieldId) return field;
    if (field.fields !== undefined) {
      const nested = field.fields.find((candidate) => candidate.fieldId === fieldId);
      if (nested !== undefined) return nested;
    }
  }
  throw new Error(`no declaration for ${fieldId}`);
}

async function server(): Promise<RunningServer> {
  const root = await mkdtemp(path.join(tmpdir(), 'axiom-signed-'));
  DIRECTORIES.push(root);
  const running = await createServedServer({ root, port: 0 });
  SERVERS.push(running);
  return running;
}

async function schedulingArtifact(): Promise<CompiledSchema> {
  const raw = parseRestrictedJson(
    await readFile(
      path.join(REPOSITORY_ROOT, 'spec/corpus/business-process/scheduling/artifact.json'),
      'utf8',
    ),
  );
  if (!isRecord(raw) || !isCompiledSchema(raw)) {
    throw new Error('scheduling/artifact.json is not a compiled schema');
  }
  return raw;
}

/** The coverage this process holds for the default principal, computed independently. */
function expectedCoverage(
  artifact: CompiledSchema,
  values: Readonly<Record<string, unknown>>,
): readonly CoveredValue[] {
  const signature = declarationOf(artifact.fields, 'f_signature');
  const covered: CoveredValue[] = [];
  for (const fieldId of signature.covers ?? []) {
    const value = values[fieldId];
    if (value === undefined) continue;
    const declaration = declarationOf(artifact.fields, fieldId);
    covered.push({
      target: { fieldId },
      value: toWireValue(value, `$.values.${fieldId}`, wireDeclarationOf(declaration)),
    });
  }
  return covered;
}

async function capture(
  running: RunningServer,
  stated: Readonly<Record<string, unknown>>,
): Promise<{ readonly status: number; readonly body: Readonly<Record<string, unknown>> }> {
  const response = await fetch(`${running.url}/api/fixtures/scheduling/signature`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ values: stated }),
  });
  const body: unknown = await response.json();
  if (!isRecord(body)) throw new Error('the signer answered no object');
  return { status: response.status, body };
}

describe('a captured signature', () => {
  it('refuses a stated value the record does not hold', async () => {
    const running = await server();
    const record = await fetch(`${running.url}/api/fixtures/scheduling`);
    const payload: unknown = await record.json();
    if (!isRecord(payload) || !isRecord(payload['values'])) throw new Error('no served record');
    const values = payload['values'];

    const outcome = await capture(running, { ...values, f_customer_name: 'Mallory' });

    expect(outcome.status).toBe(409);
    expect(outcome.body['refused']).toEqual({
      reason: 'signature_value_mismatch',
      fieldId: 'f_customer_name',
      by: 'server',
    });
    expect(outcome.body['signature']).toBeUndefined();
  });

  it('covers exactly the record’s readable targets, whatever the device states', async () => {
    const running = await server();
    const artifact = await schedulingArtifact();
    const record = await fetch(`${running.url}/api/fixtures/scheduling`);
    const payload: unknown = await record.json();
    if (!isRecord(payload) || !isRecord(payload['values'])) throw new Error('no served record');
    const values = payload['values'];

    const honest = await capture(running, values);
    expect(honest.status).toBe(200);
    const signature = honest.body['signature'];
    if (!isRecord(signature)) throw new Error('the signer captured nothing');

    const covered = expectedCoverage(artifact, values);
    expect(signature['coveredTargets']).toEqual(covered.map((entry) => entry.target));
    expect(signature['dataHash']).toBe(signatureBinding(covered, artifact.schemaVersion));

    // A device that sends fewer values does not shrink what was signed: the coverage is the
    // record's, so the same bytes come back.
    const shrunk = await capture(running, {});
    expect(shrunk.status).toBe(200);
    expect(shrunk.body['signature']).toMatchObject({
      coveredTargets: signature['coveredTargets'],
      dataHash: signature['dataHash'],
    });
  });

  it('ignores a stated value the coverage does not name', async () => {
    // `f_pet_name` is not part of scheduling's coverage; naming it can neither add it to the
    // binding nor change the digest.
    const running = await server();
    const stated = await capture(running, { f_pet_name: 'Rex', f_customer_name: 'Ada' });
    const honest = await capture(running, {});
    const signature = stated.body['signature'];
    if (!isRecord(signature)) throw new Error('the signer captured nothing');
    const targets = signature['coveredTargets'];
    if (!Array.isArray(targets)) throw new Error('no covered targets');
    expect(targets.map((target) => (isRecord(target) ? target['fieldId'] : undefined))).toEqual([
      'f_customer_name',
      'f_acceptance',
    ]);
    const honestSignature = honest.body['signature'];
    if (!isRecord(honestSignature)) throw new Error('the signer captured nothing');
    expect(signature['dataHash']).toBe(honestSignature['dataHash']);
  });

  it('refuses capture and names the missing target when a covered field is hidden by a rule', async () => {
    const running = await server();
    // Establish an agent session so the server's own record can hide the pet branch.
    const session = await fetch(`${running.url}/api/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ principal: 'agent', mode: 'bearer' }),
    });
    const sessionBody: unknown = await session.json();
    if (!isRecord(sessionBody) || typeof sessionBody['token'] !== 'string') {
      throw new Error('no bearer session token');
    }
    const authorization = `Bearer ${sessionBody['token']}`;

    const hidPet = await fetch(`${running.url}/api/fixtures/request-info/agent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization },
      body: JSON.stringify({ fieldId: 'f_has_pet', value: false }),
    });
    expect(hidPet.status).toBe(200);

    const outcome = await fetch(`${running.url}/api/fixtures/request-info/signature`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization },
      body: JSON.stringify({ values: {} }),
    });
    const body: unknown = await outcome.json();
    if (!isRecord(body)) throw new Error('the signer answered no object');

    expect(outcome.status).toBe(409);
    expect(body['refused']).toEqual({
      reason: 'signature_target_absent',
      fieldId: 'f_pet_name',
      by: 'server',
    });
    expect(body['signature']).toBeUndefined();
  });

  it('refuses capture and names the missing target when a covered field value is absent', async () => {
    const running = await server();
    const session = await fetch(`${running.url}/api/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ principal: 'agent', mode: 'bearer' }),
    });
    const sessionBody: unknown = await session.json();
    if (!isRecord(sessionBody) || typeof sessionBody['token'] !== 'string') {
      throw new Error('no bearer session token');
    }
    const authorization = `Bearer ${sessionBody['token']}`;

    const cleared = await fetch(`${running.url}/api/fixtures/scheduling/agent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization },
      body: JSON.stringify({ fieldId: 'f_customer_name', value: null }),
    });
    expect(cleared.status).toBe(200);

    const outcome = await fetch(`${running.url}/api/fixtures/scheduling/signature`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization },
      body: JSON.stringify({ values: {} }),
    });
    const body: unknown = await outcome.json();
    if (!isRecord(body)) throw new Error('the signer answered no object');

    expect(outcome.status).toBe(409);
    expect(body['refused']).toEqual({
      reason: 'signature_target_absent',
      fieldId: 'f_customer_name',
      by: 'server',
    });
    expect(body['signature']).toBeUndefined();
  });
});
