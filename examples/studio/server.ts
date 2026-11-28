/**
 * The studio's process: the built client, served from `dist` — never through a dev server.
 *
 * The studio is a client-only surface (the authoring store, the compiler and the React bindings
 * all run in the browser), so this process has one job: serve what `vite build` produced, so the
 * journeys a browser test drives are the bytes a contributor built. `/api/health` is the one
 * route it adds, because a server that answers is a server Playwright can wait on instead of a
 * sleep.
 *
 * Run it with `pnpm --dir examples/studio run serve`; `pnpm run e2e` starts it for the tests.
 * It is deliberately not part of the TypeScript project: like the Web example's server, it is the
 * runtime around the browser application, and the application is what the project typechecks.
 */
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { Server, ServerResponse } from 'node:http';
import path from 'node:path';

/** One running server: the port it listens on, and how to stop it. */
export interface RunningServer {
  readonly url: string;
  readonly close: () => Promise<void>;
}

/** The types a built Vite client serves; anything else is an opaque download. */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

/**
 * One response from `dist`.
 *
 * A source map is a build-time verification artifact, not a served file: the map is larger than
 * the bundle it describes and it hands the application's sources to anyone who asks. A missing
 * asset is a 404 rather than the shell, because returning HTML for a script hides the failed
 * load. The studio has no client-side routes, so the shell is `/` and nothing else.
 */
async function serveStatic(
  root: string,
  pathname: string,
  response: ServerResponse,
): Promise<void> {
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\//, '');
  const file = path.join(root, relative);
  // `path.join` normalises `..`, so the resolved file is outside the root exactly when the
  // request asked to leave it.
  if (file !== root && !file.startsWith(`${root}${path.sep}`)) {
    response.writeHead(403).end();
    return;
  }
  const extension = path.extname(file);
  if (extension === '.map') {
    response.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(file);
    response.writeHead(200, {
      // A rebuilt `dist` must be seen on the next load: the server exists to serve one build,
      // and a cached bundle would let a stale one answer for it.
      'cache-control': 'no-store',
      'content-type': CONTENT_TYPES[extension] ?? 'application/octet-stream',
    });
    response.end(body);
  } catch {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('not found\n');
  }
}

/** Starts the server over one `dist`, on `port`, bound to the loopback interface. */
export async function createStudioServer(options: {
  readonly root: string;
  readonly port: number;
}): Promise<RunningServer> {
  const { root, port } = options;
  const server: Server = createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    if (request.method === 'GET' && pathname === '/api/health') {
      response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      response.end(`${JSON.stringify({ ok: true })}\n`);
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { allow: 'GET, HEAD' }).end();
      return;
    }
    // A socket closed mid-response is the client's business, not this process's: an unhandled
    // rejection here would take the server down between two asset requests.
    void serveStatic(root, pathname, response).catch(() => response.destroy());
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${String(port)}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
      }),
  };
}

const isEntry = (): boolean =>
  process.argv[1] !== undefined && import.meta.filename === process.argv[1];

if (isEntry()) {
  const root = path.resolve(import.meta.dirname, 'dist');
  const port = Number(process.env['PORT'] ?? '4174');
  const running = await createStudioServer({ root, port });
  process.stdout.write(`serving ${root} on ${running.url}\n`);
}
