import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, open, rm, symlink, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import type { Server, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createStaticServer, terminalText } from '../../e2e/serve.js';
import type { StaticServer, StaticServerOptions } from '../../e2e/serve.js';

interface HttpResult {
  readonly status: number;
  readonly contentType: string | undefined;
  readonly body: string;
}

const EXPECTED_PATH_CONTROLS: readonly (readonly [string, string])[] = [
  ['\u0007', '<07>'],
  ['\u001b', '<1b>'],
  ['\u000d', '<0d>'],
  ['\u000a', '<0a>'],
  ['\u007f', '<7f>'],
  ['\u0085', '<85>'],
  ['\u009b', '<9b>'],
  ['\u061c', '<61c>'],
  ['\u200e', '<200e>'],
  ['\u200f', '<200f>'],
  ['\u202a', '<202a>'],
  ['\u202e', '<202e>'],
  ['\u2066', '<2066>'],
  ['\u2069', '<2069>'],
];

const CLI_PARITY_CONTROLS: readonly (readonly [string, string])[] = [
  ['\u0000', '<00>'],
  ...EXPECTED_PATH_CONTROLS,
];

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

async function withStaticServer<T>(
  rootDir: string,
  run: (context: { readonly staticServer: StaticServer; readonly port: number }) => Promise<T>,
  options?: StaticServerOptions,
): Promise<T> {
  const staticServer = createStaticServer(rootDir, options);
  const port = await listenEphemeral(staticServer.server);
  try {
    return await run({ staticServer, port });
  } finally {
    await closeServer(staticServer.server);
  }
}

async function captureStderr<T>(run: (lines: readonly string[]) => Promise<T>): Promise<T> {
  const stderrLines: string[] = [];
  const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    stderrLines.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
    return true;
  });
  try {
    return await run(stderrLines);
  } finally {
    stderrSpy.mockRestore();
  }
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
    // `agent: false` disables keep-alive pooling so `req` emits `close` as soon as this single
    // response ends; a pooled keep-alive agent would leave `closed` unset until socket timeout.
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

function abortAfterOpen(
  server: Server,
  port: number,
  rawPath: string,
  setOnOpened: (handler: (() => Promise<void>) | undefined) => void,
): Promise<{ readonly headersSentAtClose: boolean; readonly response: ServerResponse }> {
  return new Promise((resolve, reject) => {
    let clientClosed = false;
    let serverClosed = false;
    let headersSentAtClose = false;
    let serverResponse: ServerResponse | undefined;
    let resolveServerClosed: (() => void) | undefined;
    const serverClosedPromise = new Promise<void>((done) => {
      resolveServerClosed = done;
    });

    const finish = (): void => {
      if (clientClosed && serverClosed && serverResponse !== undefined) {
        setOnOpened(undefined);
        resolve({ headersSentAtClose, response: serverResponse });
      }
    };

    const req = request({ host: '127.0.0.1', port, path: rawPath, method: 'GET', agent: false });

    setOnOpened(async () => {
      // Destroy the client socket right after `open()` acquires the real `FileHandle` and wait
      // for the server response to register the abort before handing the handle back.
      req.destroy();
      await serverClosedPromise;
    });

    server.once('request', (_request, response) => {
      serverResponse = response;
      response.once('close', () => {
        headersSentAtClose = response.headersSent;
        serverClosed = true;
        resolveServerClosed?.();
        finish();
      });
    });

    req.on('error', () => {
      // Expected when aborting the request before headers arrive.
    });
    req.once('close', () => {
      clientClosed = true;
      finish();
    });
    req.once('response', () => {
      setOnOpened(undefined);
      reject(new Error('expected cancellation before response headers arrived'));
    });
    req.end();
  });
}

describe('the Storybook static server path and symlink containment', () => {
  let workspace = '';
  let root = '';
  let staticServer: StaticServer | undefined;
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

    staticServer = createStaticServer(root);
    port = await listenEphemeral(staticServer.server);
  });

  afterAll(async () => {
    if (staticServer !== undefined) {
      await closeServer(staticServer.server);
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
    await captureStderr(async (stderrLines) => {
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
    });
  });

  it('escapes terminal and bidi controls in stderr diagnostics for failing request paths', async () => {
    await captureStderr(async (stderrLines) => {
      // Exceeds POSIX NAME_MAX (255 bytes) so `realpath` fails with ENAMETOOLONG and includes
      // the decoded path in both the server diagnostic and Node's error message.
      const hostileSegment =
        `${EXPECTED_PATH_CONTROLS.map(([raw]) => (raw === '\u001b' ? `${raw}[2J` : raw)).join('')}` +
        'a'.repeat(300);
      const expectedEncodedSegment =
        '<07><1b>[2J<0d><0a><7f><85><9b><61c><200e><200f><202a><202e><2066><2069>' +
        'a'.repeat(300);
      const failed = await rawGet(port, `/${encodeURIComponent(hostileSegment)}`);
      expect(failed.status).toBe(500);
      expect(failed.body).toBe('internal server error');

      const output = stderrLines.join('');
      expect(output.endsWith('\n')).toBe(true);
      const bodyWithoutTrailingNewline = output.slice(0, -1);
      expect(bodyWithoutTrailingNewline).toContain('ENAMETOOLONG');
      expect(bodyWithoutTrailingNewline).toContain(expectedEncodedSegment);
      for (const [raw, expectedToken] of EXPECTED_PATH_CONTROLS) {
        expect(bodyWithoutTrailingNewline).toContain(expectedToken);
        expect(bodyWithoutTrailingNewline).not.toContain(raw);
      }
    });
  });

  it('matches axiom-cli terminal escaping across C0, C1, DEL, and Unicode bidi controls', async () => {
    for (const [raw, expectedToken] of CLI_PARITY_CONTROLS) {
      expect(terminalText(raw)).toBe(expectedToken);
    }

    const marker = `m_${CLI_PARITY_CONTROLS.map(([raw]) => raw).join('_')}_z`;
    const expectedEncoded = `m_${CLI_PARITY_CONTROLS.map(([, token]) => token).join('_')}_z`;
    expect(terminalText(marker)).toBe(expectedEncoded);

    const directory = await mkdtemp(path.join(tmpdir(), 'axiom-storybook-cli-'));
    try {
      const docPath = path.join(directory, 'parity.json');
      await writeFile(
        docPath,
        JSON.stringify({
          schemaId: 's_storybook_terminal_parity',
          schemaVersion: 1,
          exprVersion: 1,
          fields: [{ fieldId: 'f_ok', primitive: 'string', control: 'text' }],
          [marker]: true,
        }),
        'utf8',
      );
      const axiomCli = path.resolve(
        import.meta.dirname,
        '..',
        '..',
        '..',
        '..',
        'packages',
        'compiler',
        'dist',
        'cli.js',
      );
      const cliRun = spawnSync(process.execPath, [axiomCli, 'check', docPath], {
        encoding: 'utf8',
        timeout: 30_000,
      });
      if (cliRun.error !== undefined) throw cliRun.error;
      expect(cliRun.status).toBe(1);
      expect(cliRun.stderr).toContain(`\`${expectedEncoded}\``);
      for (const [raw, expectedToken] of CLI_PARITY_CONTROLS) {
        expect(cliRun.stderr).toContain(expectedToken);
        if (raw !== '\u000a') {
          expect(cliRun.stderr).not.toContain(raw);
        }
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('releases file streams cleanly across repeated mid-body client cancellations', async () => {
    await withStaticServer(root, async ({ staticServer: cancelServer, port: cancelPort }) => {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const serverResponseClosed = new Promise<void>((resolve) => {
          cancelServer.server.once('request', (_request, response) => {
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

      await vi.waitFor(() => {
        expect(cancelServer.activeResources()).toEqual({
          openHandles: 0,
          openStreams: 0,
          totalOpened: 6,
        });
      });
    });
  });

  it('releases handles and skips streaming across repeated pre-first-chunk client cancellations', async () => {
    let onLargeOpened: (() => Promise<void>) | undefined;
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
      await captureStderr(async (stderrLines) => {
        await withStaticServer(
          root,
          async ({ staticServer: cancelServer, port: cancelPort }) => {
            const responses: ServerResponse[] = [];
            for (let attempt = 0; attempt < 12; attempt += 1) {
              const result = await abortAfterOpen(
                cancelServer.server,
                cancelPort,
                '/large.bin',
                (handler) => {
                  onLargeOpened = handler;
                },
              );
              expect(result.headersSentAtClose).toBe(false);
              responses.push(result.response);
            }

            const afterCancel = await rawGet(cancelPort, '/assets/app.js');
            expect(afterCancel).toEqual({
              status: 200,
              contentType: 'text/javascript; charset=utf-8',
              body: 'export const ok = true;\n',
            });

            await vi.waitFor(() => {
              expect(cancelServer.activeResources()).toEqual({
                openHandles: 0,
                openStreams: 0,
                totalOpened: 13,
              });
            });
            expect(responses.every((res) => !res.headersSent)).toBe(true);
            expect(stderrLines).toEqual([]);
            expect(uncaught).toEqual([]);
          },
          {
            openFile: async (resolvedPath) => {
              const handle = await open(resolvedPath, 'r');
              if (resolvedPath.endsWith(`${path.sep}large.bin`) && onLargeOpened !== undefined) {
                const triggerAbort = onLargeOpened;
                onLargeOpened = undefined;
                await triggerAbort();
              }
              return handle;
            },
          },
        );
      });
    } finally {
      process.off('uncaughtException', onUncaught);
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('fails closed with 404 when the configured root directory does not exist', async () => {
    await withStaticServer(
      path.join(workspace, 'does-not-exist'),
      async ({ port: missingPort }) => {
        const result = await rawGet(missingPort, '/index.html');
        expect(result.status).toBe(404);
        expect(result.body).toBe('not found');
      },
    );
  });
});
