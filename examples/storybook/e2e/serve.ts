import { realpathSync } from 'node:fs';
import type { ReadStream } from 'node:fs';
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

function writeText(response: ServerResponse, status: number, body: string, closed = false): void {
  if (!closed && !response.destroyed && !response.headersSent) {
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

function isTerminalControl(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x061c ||
    code === 0x200e ||
    code === 0x200f ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

/**
 * Encodes C0, DEL, C1, and Unicode Bidi_Control code points as `<hex>` before stderr output.
 * Mirrors `packages/compiler/src/cli/terminal.ts`; kept local because `examples/storybook` is
 * a standalone composite project that does not depend on `examples/preview` or compiler internals.
 */
export function terminalText(value: string): string {
  let encoded = '';
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    encoded += isTerminalControl(code) ? `<${code.toString(16).padStart(2, '0')}>` : character;
  }
  return encoded;
}

function reportServerError(operation: string, targetPath: string, error: unknown): void {
  const code = errorCodeOf(error);
  const detail = error instanceof Error ? error.message : String(error);
  const label = code !== undefined ? `${code}: ${detail}` : detail;
  const line = terminalText(`storybook-static ${operation} failed for ${targetPath}: ${label}`);
  process.stderr.write(`${line}\n`);
}

function failServerError(response: ServerResponse, closed = false): void {
  if (closed || response.destroyed) return;
  if (!response.headersSent) {
    writeText(response, 500, 'internal server error', closed);
  } else {
    response.destroy();
  }
}

export interface ActiveResources {
  readonly openHandles: number;
  readonly openStreams: number;
  readonly totalOpened: number;
}

export interface StaticServerOptions {
  /** Overrides file opening for deterministic handle-lifetime instrumentation. */
  readonly openFile?: (resolvedPath: string) => Promise<FileHandle>;
}

export interface StaticServer {
  readonly server: Server;
  /** Snapshot of file handles and read streams currently held by this server instance. */
  readonly activeResources: () => ActiveResources;
}

interface ResourceTracker {
  readonly openFile: (resolvedPath: string) => Promise<FileHandle>;
  readonly trackHandle: (handle: FileHandle) => void;
  readonly closeHandle: (handle: FileHandle) => Promise<void>;
  readonly trackStream: (handle: FileHandle, stream: ReadStream) => void;
}

async function handleRequest(
  requestUrl: string | undefined,
  response: ServerResponse,
  root: string,
  tracker: ResourceTracker,
): Promise<void> {
  if (response.destroyed) return;

  let closed = false;
  let activeHandle: FileHandle | undefined;
  let activeStream: ReadStream | undefined;
  let closingHandle: Promise<void> | undefined;

  const isClosed = (): boolean => closed || response.destroyed;

  const releaseActive = (): void => {
    const handleToClose = activeHandle;
    activeHandle = undefined;
    if (handleToClose !== undefined) {
      closingHandle = tracker.closeHandle(handleToClose);
    }
    const streamToDestroy = activeStream;
    activeStream = undefined;
    if (streamToDestroy !== undefined && !streamToDestroy.destroyed) {
      streamToDestroy.destroy();
    }
  };

  const closeActiveHandle = async (): Promise<void> => {
    const handleToClose = activeHandle;
    activeHandle = undefined;
    if (handleToClose !== undefined) {
      closingHandle = tracker.closeHandle(handleToClose);
    }
    if (closingHandle !== undefined) {
      await closingHandle;
    }
  };

  // Register before the first await so a client abort during async filesystem work still
  // tears down any handle or stream acquired before `pipe`.
  response.once('close', () => {
    closed = true;
    releaseActive();
  });

  let canonicalRoot: string;
  try {
    canonicalRoot = await realpath(root);
  } catch (error) {
    if (isClosed()) return;
    if (isMissingFileError(error)) {
      writeText(response, 404, 'not found', isClosed());
      return;
    }
    reportServerError('realpath(root)', root, error);
    failServerError(response, isClosed());
    return;
  }
  if (isClosed()) return;

  const target = fileFor(requestUrl ?? '/', canonicalRoot);
  if (target.kind === 'bad-request') {
    writeText(response, 400, 'bad request', isClosed());
    return;
  }
  if (target.kind === 'forbidden') {
    writeText(response, 403, 'forbidden', isClosed());
    return;
  }

  let resolvedPath: string;
  try {
    resolvedPath = await realpath(target.path);
  } catch (error) {
    if (isClosed()) return;
    if (isMissingFileError(error)) {
      writeText(response, 404, 'not found', isClosed());
      return;
    }
    reportServerError('realpath', target.path, error);
    failServerError(response, isClosed());
    return;
  }
  if (isClosed()) return;

  // Enforce containment on the symlink-resolved path directly before opening the file.
  if (!resolvedPath.startsWith(`${canonicalRoot}${path.sep}`)) {
    writeText(response, 403, 'forbidden', isClosed());
    return;
  }

  let stage: 'open' | 'stat' | 'stream' = 'open';
  try {
    const opened = await tracker.openFile(resolvedPath);
    tracker.trackHandle(opened);
    activeHandle = opened;
    if (isClosed()) {
      await closeActiveHandle();
      return;
    }
    stage = 'stat';
    const details = await activeHandle.stat();
    if (isClosed()) {
      await closeActiveHandle();
      return;
    }
    if (!details.isFile()) {
      await closeActiveHandle();
      writeText(response, 404, 'not found', isClosed());
      return;
    }
    stage = 'stream';
    const type = MIME[path.extname(resolvedPath).toLowerCase()] ?? 'application/octet-stream';
    const handleForStream = activeHandle;
    if (handleForStream === undefined || isClosed()) {
      await closeActiveHandle();
      return;
    }
    const stream = handleForStream.createReadStream();
    // Ownership of the file descriptor transfers to the read stream (`autoClose: true`).
    activeHandle = undefined;
    activeStream = stream;
    tracker.trackStream(handleForStream, stream);
    stream.once('close', () => {
      if (activeStream === stream) activeStream = undefined;
    });
    stream.on('error', (error) => {
      if (isClosed()) return;
      reportServerError('read-stream', resolvedPath, error);
      if (!response.destroyed) response.destroy();
    });
    try {
      if (isClosed()) {
        releaseActive();
        return;
      }
      // `writeHead(200, ...)` runs synchronously before streaming starts, so headers are always
      // sent by the time a read error arrives on the stream.
      response.writeHead(200, {
        'content-type': type,
        'cache-control': 'no-store',
        'content-length': details.size,
      });
      stream.pipe(response);
    } catch (error) {
      releaseActive();
      throw error;
    }
  } catch (error) {
    await closeActiveHandle();
    if (isClosed()) return;
    if (stage !== 'stream' && isMissingFileError(error)) {
      writeText(response, 404, 'not found', isClosed());
      return;
    }
    reportServerError(stage, resolvedPath, error);
    failServerError(response, isClosed());
  }
}

/** Creates a static HTTP server strictly contained within `root`. */
export function createStaticServer(root: string, options?: StaticServerOptions): StaticServer {
  const resolvedRoot = path.resolve(root);
  const openFile = options?.openFile ?? ((filePath: string) => open(filePath, 'r'));
  const openHandles = new Set<FileHandle>();
  const openStreams = new Set<ReadStream>();
  let totalOpened = 0;

  const tracker: ResourceTracker = {
    openFile,
    trackHandle(handle: FileHandle): void {
      totalOpened += 1;
      openHandles.add(handle);
    },
    closeHandle(handle: FileHandle): Promise<void> {
      return handle
        .close()
        .catch(() => {})
        .finally(() => {
          openHandles.delete(handle);
        });
    },
    trackStream(handle: FileHandle, stream: ReadStream): void {
      openStreams.add(stream);
      stream.once('close', () => {
        openStreams.delete(stream);
        openHandles.delete(handle);
      });
    },
  };

  const server = createServer((request, response) => {
    handleRequest(request.url, response, resolvedRoot, tracker).catch((error: unknown) => {
      reportServerError('request', request.url ?? '/', error);
      failServerError(response);
    });
  });

  return {
    server,
    activeResources: () => ({
      openHandles: openHandles.size,
      openStreams: openStreams.size,
      totalOpened,
    }),
  };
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
  const { server } = createStaticServer(ROOT);
  server.listen(PORT, HOST, () => {
    // Playwright's `webServer` waits for `/index.json`; the line below is for a human running it
    // by hand.
    process.stdout.write(`storybook static on http://${HOST}:${String(PORT)} (${ROOT})\n`);
  });
}
