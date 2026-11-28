import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createServedServer } from '../examples/web/server.js';
import type { RunningServer } from '../examples/web/server.js';

/**
 * The media route is a data surface, not just a byte pipe.
 *
 * Bytes belong to the principal that captured them and are reachable only for that principal,
 * or for a principal that can read the record referencing them. The type a caller states is not
 * the type the bytes are: the server confirms the type from the bytes it stores and says so with
 * `nosniff`, so an attacker cannot make this route reflect a MIME of its choosing.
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

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const HTML = Buffer.from('<!doctype html><script>alert(1)</script>', 'utf8');

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function server(): Promise<RunningServer> {
  const root = await mkdtemp(path.join(tmpdir(), 'axiom-media-'));
  DIRECTORIES.push(root);
  const running = await createServedServer({ root, port: 0 });
  SERVERS.push(running);
  return running;
}

/** A signed-in browser: one cookie header the server issued for this principal. */
async function session(running: RunningServer, principal: string): Promise<string> {
  const response = await fetch(`${running.url}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ principal }),
  });
  const cookie = response.headers.getSetCookie()[0];
  const pair = cookie?.split(';')[0];
  if (pair === undefined) throw new Error(`the server issued no session for ${principal}`);
  return pair;
}

async function upload(
  running: RunningServer,
  cookie: string,
  bytes: Buffer,
  declaredType: string,
): Promise<Response> {
  return fetch(`${running.url}/api/media`, {
    method: 'POST',
    headers: { cookie, 'content-type': declaredType },
    body: new Uint8Array(bytes),
  });
}

async function uploadedMedia(
  running: RunningServer,
  cookie: string,
): Promise<{ readonly id: string; readonly mime: string }> {
  const response = await upload(running, cookie, PNG, 'image/png');
  expect(response.status).toBe(200);
  const body: unknown = await response.json();
  if (!isRecord(body) || !isRecord(body['media'])) throw new Error('the upload answered no media');
  const media = body['media'];
  if (typeof media['id'] !== 'string' || typeof media['mime'] !== 'string') {
    throw new Error('the upload answered an incomplete media reference');
  }
  return { id: media['id'], mime: media['mime'] };
}

describe('the media route', () => {
  it('refuses an unauthenticated upload and an unauthenticated read', async () => {
    const running = await server();
    const refusedUpload = await upload(running, '', PNG, 'image/png');
    expect(refusedUpload.status).toBe(401);

    const owner = await session(running, 'withheld');
    const media = await uploadedMedia(running, owner);
    const refusedRead = await fetch(`${running.url}/api/media/${encodeURIComponent(media.id)}`);
    expect(refusedRead.status).toBe(401);
  });

  it('does not hand one principal the media another captured', async () => {
    const running = await server();
    const owner = await session(running, 'withheld');
    const media = await uploadedMedia(running, owner);
    const other = await session(running, 'auditor');

    const crossPrincipal = await fetch(`${running.url}/api/media/${encodeURIComponent(media.id)}`, {
      headers: { cookie: other },
    });
    // The id is not an existence oracle for a different principal.
    expect(crossPrincipal.status).toBe(404);

    const own = await fetch(`${running.url}/api/media/${encodeURIComponent(media.id)}`, {
      headers: { cookie: owner },
    });
    expect(own.status).toBe(200);
  });

  it('serves the type the bytes confirm, never the type the caller declared', async () => {
    const running = await server();
    const owner = await session(running, 'withheld');
    const response = await upload(running, owner, PNG, 'text/html');
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    if (!isRecord(body) || !isRecord(body['media']))
      throw new Error('the upload answered no media');
    const media = body['media'];
    expect(media['mime']).toBe('image/png');

    const served = await fetch(
      `${running.url}/api/media/${encodeURIComponent(String(media['id']))}`,
      {
        headers: { cookie: owner },
      },
    );
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('image/png');
    expect(served.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.from(await served.arrayBuffer())).toEqual(PNG);
  });

  it('refuses bytes whose type it cannot confirm', async () => {
    const running = await server();
    const owner = await session(running, 'withheld');
    // HTML announced as an image is the reflection this route used to offer.
    const refused = await upload(running, owner, HTML, 'image/png');
    expect(refused.status).toBe(415);
    const body: unknown = await refused.json();
    expect(isRecord(body) && isRecord(body['refused']) && body['refused']['reason']).toBe(
      'unsupported_media_type',
    );
  });

  it('names media with an unguessable id rather than a sequence', async () => {
    const running = await server();
    const owner = await session(running, 'withheld');
    const first = await uploadedMedia(running, owner);
    const second = await uploadedMedia(running, owner);
    expect(first.id).not.toMatch(/^media_\d+$/);
    expect(first.id).toMatch(/^media_[A-Za-z0-9_-]{16,}$/);
    // The id is a wire identifier, not merely a random string: an upper-case spelling was a
    // real defect, and the adapter refuses a reference it cannot parse.
    expect(first.id).toMatch(/^[a-z][a-z0-9_]{0,63}$/);
    expect(second.id).not.toBe(first.id);
  });
});

describe('the recording formats', () => {
  const webm = (marker: string): Buffer =>
    Buffer.concat([
      Buffer.from([0x1a, 0x45, 0xdf, 0xa3]),
      Buffer.from('webm'),
      Buffer.from(marker),
    ]);
  const mp4 = (brand: string, marker: string): Buffer =>
    Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x18]),
      Buffer.from('ftyp'),
      Buffer.from(brand),
      Buffer.from(marker),
    ]);

  it.each([
    ['audio/webm', webm('A_OPUS')],
    ['video/webm', webm('V_VP8')],
    ['audio/mp4', mp4('M4A ', 'mp4a')],
    ['video/mp4', mp4('isom', 'avc1')],
    ['audio/ogg', Buffer.from('OggS....OpusHead')],
    [
      'audio/wav',
      Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WAVE')]),
    ],
    ['audio/mpeg', Buffer.from('ID3\u0004\u0000')],
  ])('confirms %s from the bytes', async (mime, bytes) => {
    const running = await server();
    const owner = await session(running, 'withheld');
    const response = await upload(running, owner, bytes, 'application/octet-stream');
    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(isRecord(body) && isRecord(body['media']) && body['media']['mime']).toBe(mime);
  });
});
