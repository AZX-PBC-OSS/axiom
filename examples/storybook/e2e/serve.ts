import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * A static server for the built Storybook, used by the Playwright sweep.
 *
 * The a11y and screenshot lanes must read the bytes `storybook build` emitted, not a dev
 * server's live module graph: a story that compiles in development but not in the build is
 * exactly the failure this server makes visible. The server resolves under one root and
 * refuses a path that escapes it.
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

/** The file a request path names, or a tagged refusal when malformed or outside the build root. */
function fileFor(requestPath: string): ResolvedTarget {
  let decoded: string;
  try {
    decoded = decodeURIComponent(requestPath.split('?')[0] ?? '/');
  } catch (error) {
    if (error instanceof URIError) return { kind: 'bad-request' };
    throw error;
  }
  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/u, '');
  const absolute = path.resolve(ROOT, relative);
  return absolute === ROOT || absolute.startsWith(`${ROOT}${path.sep}`)
    ? { kind: 'file', path: absolute }
    : { kind: 'forbidden' };
}

async function handleRequest(
  requestUrl: string | undefined,
  response: ServerResponse,
): Promise<void> {
  const target = fileFor(requestUrl ?? '/');
  if (target.kind === 'bad-request') {
    response.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('bad request');
    return;
  }
  if (target.kind === 'forbidden') {
    response.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('forbidden');
    return;
  }
  try {
    const details = await stat(target.path);
    if (!details.isFile()) throw new Error('not a file');
    const type = MIME[path.extname(target.path).toLowerCase()] ?? 'application/octet-stream';
    const stream = createReadStream(target.path);
    stream.on('error', () => {
      if (!response.headersSent) {
        response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
        response.end('internal server error');
      } else if (!response.destroyed) {
        response.destroy();
      }
    });
    stream.once('open', () => {
      response.writeHead(200, {
        'content-type': type,
        'cache-control': 'no-store',
        'content-length': details.size,
      });
      stream.pipe(response);
    });
  } catch {
    if (!response.headersSent) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end(`not found: ${requestUrl ?? '/'}`);
    }
  }
}

const server = createServer((request, response) => {
  handleRequest(request.url, response).catch(() => {
    if (!response.headersSent) {
      response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('internal server error');
    } else if (!response.destroyed) {
      response.destroy();
    }
  });
});

server.listen(PORT, HOST, () => {
  // Playwright's `webServer` waits for `/index.json`; the line below is for a human running it
  // by hand.
  process.stdout.write(`storybook static on http://${HOST}:${String(PORT)} (${ROOT})\n`);
});
