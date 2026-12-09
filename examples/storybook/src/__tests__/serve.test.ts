import { readdirSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import type { Server, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createStaticServer } from '../../e2e/serve.js';

function hasRawTerminalControl(text: string): boolean {
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    if (
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x061c ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    ) {
      return true;
    }
  }
  return false;
}

function countOpenFileDescriptors(): number | undefined {
  for (const fdDir of ['/dev/fd', '/proc/self/fd']) {
    try {
      return readdirSync(fdDir).length;
    } catch {
      // Try the next POSIX descriptor table.
    }
  }
  return undefined;
}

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
    let result: HttpResult | undefined;
    let closed = false;
    const finish = (): void => {
      if (result !== undefined && closed) {
        resolve(result);
      }
    };
    const req = request(
      { host: '127.0.0.1', port, path: rawPath, method: 'GET', agent: false },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
        });
        response.on('end', () => {
          result = {
            status: response.statusCode ?? 0,
            contentType: response.headers['content-type'],
            body: Buffer.concat(chunks).toString('utf8'),
          };
          finish();
        });
        response.on('error', reject);
      },
    );
    req.once('close', () => {
      closed = true;
      finish();
    });
    req.on('error', reject);
    req.end();
  });
}

function abortOnFirstChunk(port: number, rawPath: string): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    let status = 0;
    let aborted = false;
    const req = request(
      { host: '127.0.0.1', port, path: rawPath, method: 'GET', agent: false },
      (response) => {
        status = response.statusCode ?? 0;
        response.once('data', () => {
          aborted = true;
          req.destroy();
        });
        response.on('error', () => {
          // Expected when destroying the request mid-body.
        });
      },
    );
    req.on('error', (error) => {
      if (!aborted) reject(error);
    });
    req.once('close', () => {
      if (aborted) resolve(status);
      else reject(new Error('request closed before receiving the first chunk'));
    });
    req.end();
  });
}

function abortBeforeFirstChunk(
  server: Server,
  port: number,
  rawPath: string,
): Promise<{ readonly headersSentAtClose: boolean; readonly response: ServerResponse }> {
  return new Promise((resolve, reject) => {
    let clientClosed = false;
    let serverClosed = false;
    let headersSentAtClose = false;
    let serverResponse: ServerResponse | undefined;

    const finish = (): void => {
      if (clientClosed && serverClosed && serverResponse !== undefined) {
        resolve({ headersSentAtClose, response: serverResponse });
      }
    };

    const req = request({ host: '127.0.0.1', port, path: rawPath, method: 'GET', agent: false });

    server.once('request', (_request, response) => {
      serverResponse = response;
      response.once('close', () => {
        headersSentAtClose = response.headersSent;
        serverClosed = true;
        finish();
      });
      // Destroy the client connection while `handleRequest` is suspended before `writeHead`/`pipe`.
      req.destroy();
    });

    req.on('error', () => {
      // Expected when aborting the request before headers arrive.
    });
    req.once('close', () => {
      clientClosed = true;
      finish();
    });
    req.once('response', () => {
      reject(new Error('expected cancellation before response headers arrived'));
    });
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
    await writeFile(path.join(root, 'large.bin'), Buffer.alloc(4 * 1024 * 1024, 0x61));
    await writeFile(path.join(workspace, 'outside.txt'), 'outside secret', 'utf8');
    await writeFile(path.join(siblingPrefix, 'secret.txt'), 'sibling secret', 'utf8');
    await writeFile(path.join(outsideDir, 'outside.txt'), 'outside dir secret', 'utf8');

    await symlink(path.join(root, 'index.html'), path.join(root, 'internal-link.html'));
    await symlink(path.join(workspace, 'outside.txt'), path.join(root, 'escape-link.txt'));
    await symlink(outsideDir, path.join(root, 'escape-dir'));
    await symlink(root, path.join(root, 'self-link'));
    await symlink(path.join(root, 'loop-b'), path.join(root, 'loop-a'));
    await symlink(path.join(root, 'loop-a'), path.join(root, 'loop-b'));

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

  it('returns 500 and logs operational filesystem errors instead of masking them as 404', async () => {
    const stderrLines: string[] = [];
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderrLines.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
      return true;
    });
    try {
      const failed = await rawGet(port, '/loop-a');
      expect(failed.status).toBe(500);
      expect(failed.body).toBe('internal server error');
      expect(stderrLines.join('')).toContain('ELOOP');
      expect(stderrLines.join('')).toContain('loop-a');

      // A non-missing filesystem error must leave the server healthy for subsequent requests.
      const healthy = await rawGet(port, '/');
      expect(healthy).toEqual({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<h1>storybook</h1>',
      });
    } finally {
      stderrSpy.mockRestore();
    }
  });

  it('escapes terminal and bidi controls in stderr diagnostics for failing request paths', async () => {
    const stderrLines: string[] = [];
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderrLines.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
      return true;
    });
    try {
      // Exceeds POSIX NAME_MAX (255 bytes) so `realpath` fails with ENAMETOOLONG and includes
      // the decoded path in both the server diagnostic and Node's error message.
      const hostilePath = `/%1b%5B2J%0d%0a%7f%c2%9b%d8%9c%e2%80%ae%e2%81%a6${'a'.repeat(300)}`;
      const failed = await rawGet(port, hostilePath);
      expect(failed.status).toBe(500);
      expect(failed.body).toBe('internal server error');

      const output = stderrLines.join('');
      expect(output.endsWith('\n')).toBe(true);
      const bodyWithoutTrailingNewline = output.slice(0, -1);
      expect(hasRawTerminalControl(bodyWithoutTrailingNewline)).toBe(false);
      expect(bodyWithoutTrailingNewline).toContain('ENAMETOOLONG');
      expect(bodyWithoutTrailingNewline).toContain('<1b>[2J');
      expect(bodyWithoutTrailingNewline).toContain('<0d><0a>');
      expect(bodyWithoutTrailingNewline).toContain('<7f>');
      expect(bodyWithoutTrailingNewline).toContain('<9b>');
      expect(bodyWithoutTrailingNewline).toContain('<61c>');
      expect(bodyWithoutTrailingNewline).toContain('<202e>');
      expect(bodyWithoutTrailingNewline).toContain('<2066>');
    } finally {
      stderrSpy.mockRestore();
    }
  });

  it('releases file streams cleanly across repeated mid-body client cancellations', async () => {
    const openFdsBefore = countOpenFileDescriptors();
    if (process.platform !== 'win32') {
      expect(openFdsBefore).toBeDefined();
    }

    const cancelServer = createStaticServer(root);
    const cancelPort = await listenEphemeral(cancelServer);
    let serverClosed = false;
    try {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const serverResponseClosed = new Promise<void>((resolve) => {
          cancelServer.once('request', (_request, response) => {
            response.once('close', () => {
              resolve();
            });
          });
        });

        const status = await abortOnFirstChunk(cancelPort, '/large.bin');
        expect(status).toBe(200);
        await serverResponseClosed;
      }

      const afterCancel = await rawGet(cancelPort, '/assets/app.js');
      expect(afterCancel).toEqual({
        status: 200,
        contentType: 'text/javascript; charset=utf-8',
        body: 'export const ok = true;\n',
      });

      await closeServer(cancelServer);
      serverClosed = true;

      const openFdsAfter = countOpenFileDescriptors();
      if (openFdsBefore !== undefined && openFdsAfter !== undefined) {
        expect(openFdsAfter).toBeLessThanOrEqual(openFdsBefore + 1);
      }
    } finally {
      if (!serverClosed) {
        await closeServer(cancelServer);
      }
    }
  });

  it('releases handles and skips streaming across repeated pre-first-chunk client cancellations', async () => {
    const openFdsBefore = countOpenFileDescriptors();
    if (process.platform !== 'win32') {
      expect(openFdsBefore).toBeDefined();
    }

    const cancelServer = createStaticServer(root);
    const cancelPort = await listenEphemeral(cancelServer);
    let serverClosed = false;
    const stderrLines: string[] = [];
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderrLines.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
      return true;
    });
    const uncaught: unknown[] = [];
    const onUncaught = (error: unknown): void => {
      uncaught.push(error);
    };
    const onUnhandled = (reason: unknown): void => {
      uncaught.push(reason);
    };
    process.on('uncaughtException', onUncaught);
    process.on('unhandledRejection', onUnhandled);
    try {
      const responses: ServerResponse[] = [];
      for (let attempt = 0; attempt < 12; attempt += 1) {
        const result = await abortBeforeFirstChunk(cancelServer, cancelPort, '/large.bin');
        expect(result.headersSentAtClose).toBe(false);
        responses.push(result.response);
      }

      // A subsequent real request forces the event loop and libuv pool past any pending async I/O.
      const afterCancel = await rawGet(cancelPort, '/assets/app.js');
      expect(afterCancel).toEqual({
        status: 200,
        contentType: 'text/javascript; charset=utf-8',
        body: 'export const ok = true;\n',
      });

      // Close the ephemeral server so its listening and accepted sockets release before reading
      // the OS descriptor table; leaked file handles remain open past `server.close()`.
      await closeServer(cancelServer);
      serverClosed = true;

      // None of the aborted pre-pipe responses should have proceeded to write headers, leak file
      // descriptors, or report errors.
      const openFdsAfter = countOpenFileDescriptors();
      if (openFdsBefore !== undefined && openFdsAfter !== undefined) {
        expect(openFdsAfter).toBeLessThanOrEqual(openFdsBefore + 1);
      }
      expect(responses.every((res) => !res.headersSent)).toBe(true);
      expect(stderrLines).toEqual([]);
      expect(uncaught).toEqual([]);
    } finally {
      process.off('uncaughtException', onUncaught);
      process.off('unhandledRejection', onUnhandled);
      stderrSpy.mockRestore();
      if (!serverClosed) {
        await closeServer(cancelServer);
      }
    }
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
