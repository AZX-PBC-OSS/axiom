import { mkdtemp, rm } from 'node:fs/promises';
import { request as httpRequest, ServerResponse } from 'node:http';
import type { ClientRequest } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isRecord } from '@azx-pbc/axiom-runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServedServer } from '../../server.js';
import type { RunningServer } from '../../server.js';

/**
 * The demo store's disposition of an upload whose caller went away.
 *
 * A capture panel bounds its wait and can be cancelled, so a request may be abandoned while its
 * bytes are already on the way to the server. Aborting the device's wait does not roll back a
 * server write, so the server itself keeps an upload only while its confirmation can reach the
 * caller and leaves nothing behind for an object no record references.
 *
 * The bytes stored here are the ones the route confirms as PNG, so a case that ends in the store
 * is distinguishable from one that was refused before it.
 */

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

const SERVERS: RunningServer[] = [];
const DIRECTORIES: string[] = [];
const REQUESTS: ClientRequest[] = [];
const RESPONSES: ServerResponse[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (RESPONSES.length > 0) RESPONSES.pop()?.destroy();
  while (REQUESTS.length > 0) REQUESTS.pop()?.destroy();
  while (SERVERS.length > 0) await SERVERS.pop()?.close();
  while (DIRECTORIES.length > 0) {
    const directory = DIRECTORIES.pop();
    if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  }
});

async function servedApi(): Promise<RunningServer> {
  const root = await mkdtemp(path.join(tmpdir(), 'axiom-media-store-'));
  DIRECTORIES.push(root);
  const running = await createServedServer({ root, port: 0 });
  SERVERS.push(running);
  return running;
}

/** A signed-in browser: the cookie header the server issued for this principal. */
async function session(running: RunningServer): Promise<string> {
  const response = await fetch(`${running.url}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ principal: 'default' }),
  });
  const cookie = response.headers.getSetCookie()[0]?.split(';')[0];
  if (cookie === undefined) throw new Error('the demo server issued no session');
  return cookie;
}

/** One upload the caller waited for, answered with the id the server stored. */
async function upload(running: RunningServer, cookie: string): Promise<string> {
  const response = await fetch(`${running.url}/api/media`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'image/png' },
    body: PNG_BYTES,
  });
  expect(response.status).toBe(200);
  const body: unknown = await response.json();
  const media = isRecord(body) ? body['media'] : undefined;
  const id = isRecord(media) ? media['id'] : undefined;
  if (typeof id !== 'string') throw new Error('the upload answered no media id');
  return id;
}

/**
 * Start an upload and close the connection before its body is complete.
 *
 * This is the shape of an upload the caller gave up on: the reader cancelled, or the panel's
 * deadline passed, while the bytes were still on their way. The stated length is longer than the
 * body sent, so the server cannot mistake a truncated request for a complete one.
 */
function cancelUploadMidBody(
  running: RunningServer,
  cookie: string,
  bytes: Uint8Array,
): Promise<void> {
  const url = new URL(running.url);
  return new Promise((resolve) => {
    const request = httpRequest({
      hostname: url.hostname,
      port: url.port,
      path: '/api/media',
      method: 'POST',
      headers: {
        cookie,
        'content-type': 'image/png',
        'content-length': String(bytes.length + 64),
      },
    });
    request.on('error', () => resolve());
    request.on('close', () => resolve());
    // The write callback means the partial body has left this process; destroying there avoids a
    // wall-clock delay while the declared longer body remains incomplete.
    request.write(Buffer.from(bytes.subarray(0, 8)), () => request.destroy());
  });
}

interface HeldConfirmation {
  readonly response: ServerResponse;
  readonly chunk: unknown;
}

describe('the demo media store', () => {
  it('serves back the bytes of an upload whose confirmation reached the caller', async () => {
    const running = await servedApi();
    const cookie = await session(running);
    const id = await upload(running, cookie);
    expect(running.retainedMediaIds()).toEqual([id]);

    const served = await fetch(`${running.url}/api/media/${encodeURIComponent(id)}`, {
      headers: { cookie },
    });
    expect(served.status).toBe(200);
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(PNG_BYTES);
  });

  it('withdraws a stored upload whose caller closes before the late confirmation', async () => {
    const running = await servedApi();
    const cookie = await session(running);
    const kept = await upload(running, cookie);
    const held = Promise.withResolvers<HeldConfirmation>();
    vi.spyOn(ServerResponse.prototype, 'end').mockImplementation(function (
      this: ServerResponse,
      chunk?: unknown,
    ): ServerResponse {
      if (this.req.url === '/api/media' && this.req.method === 'POST') {
        held.resolve({ response: this, chunk });
        return this;
      }
      throw new Error('an unrelated response raced the held media confirmation');
    });

    try {
      const url = new URL(running.url);
      const request = httpRequest({
        hostname: url.hostname,
        port: url.port,
        path: '/api/media',
        method: 'POST',
        headers: {
          cookie,
          'content-type': 'image/png',
          'content-length': String(PNG_BYTES.length),
        },
      });
      REQUESTS.push(request);
      request.on('error', () => undefined);
      request.end(Buffer.from(PNG_BYTES));

      // The full body has been confirmed and stored, but its response is still open. Closing the
      // real socket now is the abandoned late completion the route must withdraw.
      const confirmation = await held.promise;
      RESPONSES.push(confirmation.response);
      const closed = confirmation.response.destroyed
        ? Promise.resolve()
        : new Promise<void>((resolve) => confirmation.response.once('close', resolve));
      request.destroy();
      await closed;
      vi.restoreAllMocks();
      confirmation.response.end(confirmation.chunk);

      const next = await upload(running, cookie);
      expect(running.retainedMediaIds()).toEqual([kept, next]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('keeps nothing when a cancelled upload closes mid-body', async () => {
    const running = await servedApi();
    const cookie = await session(running);
    const kept = await upload(running, cookie);
    expect(running.retainedMediaIds()).toEqual([kept]);

    await cancelUploadMidBody(running, cookie, PNG_BYTES);
    // The next acknowledged upload is the barrier: the server handled the closed connection before
    // it accepted this one, so what the store retains afterwards is the whole answer.
    const next = await upload(running, cookie);
    expect(running.retainedMediaIds()).toEqual([kept, next]);
    // The store still serves what it acknowledged, so the cancellation removed the abandoned
    // bytes rather than interrupting the route itself.
    const served = await fetch(`${running.url}/api/media/${encodeURIComponent(kept)}`, {
      headers: { cookie },
    });
    expect(served.status).toBe(200);
  });
});
