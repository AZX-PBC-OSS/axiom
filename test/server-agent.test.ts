import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createServedServer } from '../examples/web/server.js';
import type { RunningServer } from '../examples/web/server.js';

/**
 * The agent route is a capability, not an open door.
 *
 * Acting as the agent means holding the capability that names the act. Without it the route is
 * forbidden, whatever principal the caller's session names. And a fill lands on the caller's own
 * record: an agent filling one principal's form must not edit the record every other principal
 * reads.
 */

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

async function server(): Promise<RunningServer> {
  const root = await mkdtemp(path.join(tmpdir(), 'axiom-agent-'));
  DIRECTORIES.push(root);
  const running = await createServedServer({ root, port: 0 });
  SERVERS.push(running);
  return running;
}

async function session(running: RunningServer, principal: string): Promise<string> {
  const response = await fetch(`${running.url}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ principal }),
  });
  const pair = response.headers.getSetCookie()[0]?.split(';')[0];
  if (pair === undefined) throw new Error(`the server issued no session for ${principal}`);
  return pair;
}

async function recordValues(
  running: RunningServer,
  cookie: string,
  fixture: string,
): Promise<Readonly<Record<string, unknown>>> {
  const response = await fetch(`${running.url}/api/fixtures/${fixture}`, {
    headers: { cookie, accept: 'application/json' },
  });
  const body: unknown = await response.json();
  if (!isRecord(body) || !isRecord(body['values']))
    throw new Error('the record answered no values');
  return body['values'];
}

describe('the agent route', () => {
  it('refuses a caller that does not hold the agent capability', async () => {
    const running = await server();
    const guest = await session(running, 'guest');
    const response = await fetch(`${running.url}/api/fixtures/signup/agent`, {
      method: 'POST',
      headers: { cookie: guest, 'content-type': 'application/json' },
      body: JSON.stringify({ fieldId: 'f_email', value: 'agent@example.com' }),
    });
    expect(response.status).toBe(403);
    const body: unknown = await response.json();
    expect(
      isRecord(body) && isRecord(body['refused']) ? body['refused']['reason'] : undefined,
    ).toBe('agent_capability_required');
  });

  it('refuses a non-string field id with a 400 invalid_body response', async () => {
    const running = await server();
    const agent = await session(running, 'agent');
    const before = await recordValues(running, agent, 'request-info');

    const response = await fetch(`${running.url}/api/fixtures/request-info/agent`, {
      method: 'POST',
      headers: { cookie: agent, 'content-type': 'application/json' },
      body: JSON.stringify({ fieldId: ['f_response_ref'], value: 'resp-not-coerced' }),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      refused: { reason: 'invalid_body', detail: 'fieldId must be a string', by: 'server' },
    });
    expect(await recordValues(running, agent, 'request-info')).toEqual(before);
  });

  it.each([
    ['wrong-typed value', { fieldId: 'f_response_ref', value: 123 }],
    ['missing value', { fieldId: 'f_response_ref' }],
  ])(
    'refuses a %s with a 400 invalid_value response and leaves the record unchanged',
    async (_label, payload) => {
      const running = await server();
      const agent = await session(running, 'agent');
      const before = await recordValues(running, agent, 'request-info');

      const response = await fetch(`${running.url}/api/fixtures/request-info/agent`, {
        method: 'POST',
        headers: { cookie: agent, 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });

      expect(response.status).toBe(400);
      const body: unknown = await response.json();
      expect(body).toEqual({
        refused: {
          reason: 'invalid_value',
          fieldId: 'f_response_ref',
          detail: expect.any(String),
          by: 'server',
        },
      });
      expect(await recordValues(running, agent, 'request-info')).toEqual(before);
    },
  );

  it('fills the calling principal record, not a record every principal shares', async () => {
    const running = await server();
    const agent = await session(running, 'agent');
    const filled = await fetch(`${running.url}/api/fixtures/request-info/agent`, {
      method: 'POST',
      headers: { cookie: agent, 'content-type': 'application/json' },
      body: JSON.stringify({ fieldId: 'f_response_ref', value: 'resp-agent-scoped' }),
    });
    expect(filled.status).toBe(200);

    const agentValues = await recordValues(running, agent, 'request-info');
    expect(agentValues['f_response_ref']).toBe('resp-agent-scoped');

    // The same fixture read by another principal still holds its own value.
    const other = await session(running, 'default');
    const otherValues = await recordValues(running, other, 'request-info');
    expect(otherValues['f_response_ref']).not.toBe('resp-agent-scoped');
  });
});
