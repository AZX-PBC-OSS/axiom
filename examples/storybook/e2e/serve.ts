import { realpathSync } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { Server, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * A static server for the built Storybook, used by the Playwright sweep.
 *
 * The a11y and screenshot lanes must read the bytes `storybook build` emitted, not a dev
 * server's live module graph: a story that compiles in development but not in the build is
 * exactly the failure this server makes visible. The server resolves under one root and
 * refuses any path or symlink that escapes it. Keeping this small custom reader instead of
 * `sirv` or `send` avoids another tool dependency while enforcing explicit `realpath`-resolved
 * containment and `open`-then-`stat` under one root.
 */

const ROOT = path.resolve(fileURLToPath(new URL('../storybook-static', import.meta.url)));
const PORT = Number.parseInt(process.env['PORT'] ?? '6007', 10);
const HOST = '127.0.0.1';

const MIME: Readonly<Record<string, string>> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

type ResolvedTarget =
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'bad-request' }
  | { readonly kind: 'forbidden' };

/** The candidate file a request path names, or a tagged refusal when malformed or outside root. */
function fileFor(requestPath: string, root: string): ResolvedTarget {
  let decoded: string;
  try {
    decoded = decodeURIComponent(requestPath.split('?')[0] ?? '/');
  } catch (error) {
    if (error instanceof URIError) return { kind: 'bad-request' };
    throw error;
  }
  if (decoded.includes('\0')) return { kind: 'bad-request' };
  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/u, '');
  const absolute = path.resolve(root, relative);
  return absolute.startsWith(`${root}${path.sep}`)
    ? { kind: 'file', path: absolute }
    : { kind: 'forbidden' };
}

function writeText(response: ServerResponse, status: number, body: string): void {
  if (!response.headersSent) {
    response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
    response.end(body);
  }
}

function errorCodeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return undefined;
  }
  return typeof error.code === 'string' ? error.code : undefined;
}

function isMissingFileError(error: unknown): boolean {
  const code = errorCodeOf(error);
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function reportServerError(operation: string, targetPath: string, error: unknown): void {
  const code = errorCodeOf(error);
  const detail = error instanceof Error ? error.message : String(error);
  const label = code !== undefined ? `${code}: ${detail}` : detail;
  process.stderr.write(`storybook-static ${operation} failed for ${targetPath}: ${label}\n`);
}

function failServerError(response: ServerResponse): void {
  if (!response.headersSent) {
    writeText(response, 500, 'internal server error');
  } else if (!response.destroyed) {
    response.destroy();
  }
}

async function handleRequest(
  requestUrl: string | undefined,
  response: ServerResponse,
  root: string,
): Promise<void> {
  let canonicalRoot: string;
  try {
    canonicalRoot = await realpath(root);
  } catch (error) {
    if (isMissingFileError(error)) {
      writeText(response, 404, 'not found');
      return;
    }
    reportServerError('realpath(root)', root, error);
    failServerError(response);
    return;
  }

  const target = fileFor(requestUrl ?? '/', canonicalRoot);
  if (target.kind === 'bad-request') {
    writeText(response, 400, 'bad request');
    return;
  }
  if (target.kind === 'forbidden') {
    writeText(response, 403, 'forbidden');
    return;
  }

  let resolvedPath: string;
  try {
    resolvedPath = await realpath(target.path);
  } catch (error) {
    if (isMissingFileError(error)) {
      writeText(response, 404, 'not found');
      return;
    }
    reportServerError('realpath', target.path, error);
    failServerError(response);
    return;
  }

  // Enforce containment on the symlink-resolved path directly before opening the file.
  if (!resolvedPath.startsWith(`${canonicalRoot}${path.sep}`)) {
    writeText(response, 403, 'forbidden');
    return;
  }

  let handle: FileHandle | undefined;
  let stage: 'open' | 'stat' | 'stream' = 'open';
  try {
    handle = await open(resolvedPath, 'r');
    stage = 'stat';
    const details = await handle.stat();
    if (!details.isFile()) {
      const toClose = handle;
      handle = undefined;
      await toClose.close().catch(() => {});
      writeText(response, 404, 'not found');
      return;
    }
    stage = 'stream';
    const type = MIME[path.extname(resolvedPath).toLowerCase()] ?? 'application/octet-stream';
    const stream = handle.createReadStream();
    // Ownership of the file descriptor transfers to the read stream (`autoClose: true`).
    handle = undefined;
    try {
      response.once('close', () => {
        if (!stream.destroyed) stream.destroy();
      });
      // `writeHead(200, ...)` runs synchronously before streaming starts, so headers are always
      // sent by the time a read error arrives on the stream.
      stream.on('error', (error) => {
        reportServerError('read-stream', resolvedPath, error);
        if (!response.destroyed) response.destroy();
      });
      response.writeHead(200, {
        'content-type': type,
        'cache-control': 'no-store',
        'content-length': details.size,
      });
      stream.pipe(response);
    } catch (error) {
      stream.destroy();
      throw error;
    }
  } catch (error) {
    if (handle !== undefined) {
      await handle.close().catch(() => {});
    }
    if (stage !== 'stream' && isMissingFileError(error)) {
      writeText(response, 404, 'not found');
      return;
    }
    reportServerError(stage, resolvedPath, error);
    failServerError(response);
  }
}

/** Creates a static HTTP server strictly contained within `root`. */
export function createStaticServer(root: string): Server {
  const resolvedRoot = path.resolve(root);
  return createServer((request, response) => {
    handleRequest(request.url, response, resolvedRoot).catch((error: unknown) => {
      reportServerError('request', request.url ?? '/', error);
      failServerError(response);
    });
  });
}

function isDirectEntry(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(entry) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isDirectEntry()) {
  const server = createStaticServer(ROOT);
  server.listen(PORT, HOST, () => {
    // Playwright's `webServer` waits for `/index.json`; the line below is for a human running it
    // by hand.
    process.stdout.write(`storybook static on http://${HOST}:${String(PORT)} (${ROOT})\n`);
  });
}
