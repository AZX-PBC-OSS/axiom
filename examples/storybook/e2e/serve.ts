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
 * refuses any path or symlink that escapes it.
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

async function handleRequest(
  requestUrl: string | undefined,
  response: ServerResponse,
  root: string,
): Promise<void> {
  let canonicalRoot: string;
  try {
    canonicalRoot = await realpath(root);
  } catch {
    writeText(response, 404, 'not found');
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
  } catch {
    writeText(response, 404, 'not found');
    return;
  }

  // Enforce containment on the symlink-resolved path directly before opening the file.
  if (!resolvedPath.startsWith(`${canonicalRoot}${path.sep}`)) {
    writeText(response, 403, 'forbidden');
    return;
  }

  let handle: FileHandle | undefined;
  try {
    handle = await open(resolvedPath, 'r');
    const details = await handle.stat();
    if (!details.isFile()) {
      await handle.close();
      handle = undefined;
      writeText(response, 404, 'not found');
      return;
    }
    const type = MIME[path.extname(resolvedPath).toLowerCase()] ?? 'application/octet-stream';
    const stream = handle.createReadStream();
    // Ownership of the file descriptor transfers to the read stream (`autoClose: true`).
    handle = undefined;
    try {
      response.once('close', () => {
        if (!stream.destroyed) stream.destroy();
      });
      stream.on('error', () => {
        if (!response.headersSent) {
          writeText(response, 500, 'internal server error');
        } else if (!response.destroyed) {
          response.destroy();
        }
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
  } catch {
    if (handle !== undefined) {
      await handle.close().catch(() => {});
    }
    writeText(response, 404, 'not found');
  }
}

/** Creates a static HTTP server strictly contained within `root`. */
export function createStaticServer(root: string): Server {
  const resolvedRoot = path.resolve(root);
  return createServer((request, response) => {
    handleRequest(request.url, response, resolvedRoot).catch(() => {
      if (!response.headersSent) {
        writeText(response, 500, 'internal server error');
      } else if (!response.destroyed) {
        response.destroy();
      }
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
