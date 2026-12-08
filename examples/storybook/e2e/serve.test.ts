import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaticServer } from './serve.js';

interface HttpResult {
  readonly status: number;
  readonly contentType: string | undefined;
  readonly body: string;
}

async function listenEphemeral(server: Server): Promise<number> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('expected an ephemeral TCP port');
  }
  return address.port;
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error !== undefined && error !== null) reject(error);
      else resolve();
    });
  });
}

function rawGet(port: number, rawPath: string): Promise<HttpResult> {
  return new Promise<HttpResult>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: rawPath, method: 'GET' }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
      });
      response.on('end', () => {
        resolve({
          status: response.statusCode ?? 0,
          contentType: response.headers['content-type'],
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
      response.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

describe('the Storybook static server path and symlink containment', () => {
  let workspace = '';
  let root = '';
  let server: Server | undefined;
  let port = 0;

  beforeAll(async () => {
    workspace = await mkdtemp(path.join(tmpdir(), 'axiom-storybook-serve-'));
    root = path.join(workspace, 'root');
    const siblingPrefix = path.join(workspace, 'root-sibling');
    const outsideDir = path.join(workspace, 'outside-dir');

    await mkdir(path.join(root, 'assets'), { recursive: true });
    await mkdir(path.join(root, 'subdir'), { recursive: true });
    await mkdir(siblingPrefix, { recursive: true });
    await mkdir(outsideDir, { recursive: true });

    await writeFile(path.join(root, 'index.html'), '<h1>storybook</h1>', 'utf8');
    await writeFile(path.join(root, 'assets/app.js'), 'export const ok = true;\n', 'utf8');
    await writeFile(path.join(workspace, 'outside.txt'), 'outside secret', 'utf8');
    await writeFile(path.join(siblingPrefix, 'secret.txt'), 'sibling secret', 'utf8');
    await writeFile(path.join(outsideDir, 'outside.txt'), 'outside dir secret', 'utf8');

    await symlink(path.join(root, 'index.html'), path.join(root, 'internal-link.html'));
    await symlink(path.join(workspace, 'outside.txt'), path.join(root, 'escape-link.txt'));
    await symlink(outsideDir, path.join(root, 'escape-dir'));
    await symlink(root, path.join(root, 'self-link'));

    server = createStaticServer(root);
    port = await listenEphemeral(server);
  });

  afterAll(async () => {
    if (server !== undefined) {
      await closeServer(server);
    }
    if (workspace !== '') {
      await rm(workspace, { recursive: true, force: true });
    }
  });

  it('serves files inside the root with expected MIME types', async () => {
    const index = await rawGet(port, '/');
    expect(index).toEqual({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<h1>storybook</h1>',
    });

    const script = await rawGet(port, '/assets/app.js?v=1');
    expect(script).toEqual({
      status: 200,
      contentType: 'text/javascript; charset=utf-8',
      body: 'export const ok = true;\n',
    });
  });

  it('allows an internal symlink whose target remains inside the root', async () => {
    const linked = await rawGet(port, '/internal-link.html');
    expect(linked).toEqual({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<h1>storybook</h1>',
    });
  });

  it.each([
    ['a missing file', '/missing.js'],
    ['a directory inside the root', '/subdir'],
  ] as const)('returns 404 for %s (%s)', async (_label, reqPath) => {
    const result = await rawGet(port, reqPath);
    expect(result.status).toBe(404);
    expect(result.body).toBe('not found');
  });

  it.each([
    ['malformed percent encoding', '/%E0%A4%A'],
    ['an encoded null byte', '/index.html%00.js'],
  ] as const)('returns 400 for %s (%s)', async (_label, reqPath) => {
    const result = await rawGet(port, reqPath);
    expect(result.status).toBe(400);
    expect(result.body).toBe('bad request');
  });

  it.each([
    ['dot-dot traversal', '/../outside.txt'],
    ['encoded dot-dot traversal', '/%2e%2e/outside.txt'],
    ['sibling directory sharing root prefix', '/../root-sibling/secret.txt'],
    ['symlink targeting a file outside root', '/escape-link.txt'],
    ['symlinked directory targeting outside root', '/escape-dir/outside.txt'],
    ['symlink targeting the root directory itself', '/self-link'],
  ] as const)('refuses %s (%s) with 403', async (_label, reqPath) => {
    const result = await rawGet(port, reqPath);
    expect(result.status).toBe(403);
    expect(result.body).toBe('forbidden');
  });

  it('fails closed with 404 when the configured root directory does not exist', async () => {
    const missingServer = createStaticServer(path.join(workspace, 'does-not-exist'));
    const missingPort = await listenEphemeral(missingServer);
    try {
      const result = await rawGet(missingPort, '/index.html');
      expect(result.status).toBe(404);
      expect(result.body).toBe('not found');
    } finally {
      await closeServer(missingServer);
    }
  });
});
