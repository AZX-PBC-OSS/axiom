/**
 * The offline shell.
 *
 * The build writes `sw.js` at the site root and replaces the two placeholders below: the cache
 * version (a hash of the emitted files) and the list of those files. The worker therefore knows
 * exactly the build it belongs to, precaches its index, JavaScript and CSS, and deletes every
 * other version's cache when it activates.
 *
 * Navigations are cache-first, but the shell depends on connectivity. Online, the cached shell
 * carries the server's marker, so the page asks the API for its record. Offline, the worker
 * answers with a copy of the same shell whose marker has been removed: the page evaluates the
 * bundled artifact, keeps its draft and queues a submission, instead of offering a server path
 * that cannot succeed.
 *
 * This worker never caches an `/api/` response. An API answer is one principal's projection —
 * the server withholds what that principal may not read — and a cache is keyed by URL alone, so
 * a cached `/api/fixtures/signup` would hand principal A's record to principal B on a cache hit
 * and bypass the server's every check. The cache below therefore holds the build's own files and
 * nothing else. An offline read of a server record is out of scope for this demo: the unmarked
 * shell is the device's own answer, and the queue is the only thing that survives the network.
 */

declare const __AXIOM_SW_VERSION__: string;
declare const __AXIOM_SW_PRECACHE__: readonly string[];

const CACHE_PREFIX = 'axiom-example-web:';
const CACHE_NAME = `${CACHE_PREFIX}${__AXIOM_SW_VERSION__}`;
const SHELL = '/';
const INDEX = '/index.html';
/** The same shell with the served-API marker removed; the cache key is internal to the worker. */
const OFFLINE_SHELL = '/__axiom-offline-shell';
const API_MARKER = /\s*<meta[^>]*name="axiom-api"[^>]*>/i;
const CONTENT_ATTRIBUTE = /content="([^"]*)"/i;
const OFFLINE_API_MARKER = 'axiom-offline-api';

interface WorkerClients {
  claim?: () => Promise<void>;
}

const scope = globalThis as unknown as { readonly clients?: WorkerClients };

interface ExtendableEventLike extends Event {
  waitUntil(promise: Promise<unknown>): void;
}

interface FetchEventLike extends Event {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}

function isExtendable(event: Event): event is ExtendableEventLike {
  return typeof (event as Partial<ExtendableEventLike>).waitUntil === 'function';
}

function isFetch(event: Event): event is FetchEventLike {
  const candidate = event as Partial<FetchEventLike>;
  return (
    typeof candidate.respondWith === 'function' &&
    typeof candidate.request === 'object' &&
    candidate.request !== null
  );
}

/**
 * Keeps the shell the server marks, and a copy with the marker removed.
 *
 * The marker is how the page knows an API owns its record. A navigation that happens with no
 * network must not paint the served shell: the device has no server to ask, and a page that
 * thought it did would offer a Submit that only fails. The stripped copy is the offline build's
 * own path — the bundled artifact, the draft and the queue — so the answer is the device's.
 */
function offlineShellText(shell: string): string {
  const marker = API_MARKER.exec(shell);
  const apiBase = marker?.[0].match(CONTENT_ATTRIBUTE)?.[1];
  // The served marker is what makes the page ask the server; remove it so the bundled artifact
  // and the queue answer. The host layer still needs the API root for the queue's flush, and a
  // second marker that `servedApiBase()` does not read states it without turning the page back
  // into a client waiting on a server that is not there.
  const offlineMarker =
    apiBase === undefined ? '' : `<meta name="${OFFLINE_API_MARKER}" content="${apiBase}" />\n  `;
  return shell.replace(API_MARKER, '').replace('</head>', `${offlineMarker}</head>`);
}

async function storeOfflineShell(cache: Cache, shell: string): Promise<void> {
  await cache.put(
    OFFLINE_SHELL,
    new Response(offlineShellText(shell), {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    }),
  );
}

async function install(): Promise<void> {
  const cache = await caches.open(CACHE_NAME);
  await Promise.all(
    [...new Set(__AXIOM_SW_PRECACHE__)].map(async (path) => {
      // `reload` keeps the HTTP cache out of the install: the shell this worker records must be
      // the one this build serves, not a heuristic copy from the visit before it.
      const response = await fetch(path, { cache: 'reload' });
      if (!response.ok) throw new Error(`precache ${path} answered ${String(response.status)}`);
      await cache.put(path, response);
    }),
  );
  const shell = (await cache.match(SHELL)) ?? (await cache.match(INDEX));
  if (shell !== undefined) await storeOfflineShell(cache, await shell.text());
}

async function activate(): Promise<void> {
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map((name) => caches.delete(name)),
  );
  await scope.clients?.claim?.();
}

async function cacheFirst(request: Request): Promise<Response> {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached !== undefined) return cached;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

async function navigationResponse(request: Request): Promise<Response> {
  const cache = await caches.open(CACHE_NAME);
  if (!navigator.onLine) {
    const offline = await cache.match(OFFLINE_SHELL);
    if (offline !== undefined) return offline;
  }
  const cached =
    (await cache.match(SHELL)) ??
    (await cache.match(INDEX)) ??
    (await cache.match(request, { ignoreSearch: true }));
  if (cached !== undefined) return cached;
  try {
    const response = await fetch(request);
    if (response.ok) {
      const copy = response.clone();
      await cache.put(SHELL, response.clone());
      await storeOfflineShell(cache, await copy.text());
    }
    return response;
  } catch (error) {
    const fallback = await cache.match(OFFLINE_SHELL);
    if (fallback !== undefined) return fallback;
    throw error;
  }
}

globalThis.addEventListener('install', (event) => {
  if (!isExtendable(event)) return;
  event.waitUntil(install());
});

globalThis.addEventListener('activate', (event) => {
  if (!isExtendable(event)) return;
  event.waitUntil(activate());
});

globalThis.addEventListener('fetch', (event) => {
  if (!isFetch(event)) return;
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== globalThis.location.origin) return;
  // No API response is intercepted or cached. A session POST and a record GET both belong to
  // the server's answer for one principal, and replaying either from a URL-keyed cache would
  // let one session answer for another.
  if (url.pathname.startsWith('/api')) return;
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate') {
    event.respondWith(navigationResponse(request));
    return;
  }
  if (url.pathname.startsWith('/assets/') || url.pathname === SHELL || url.pathname === INDEX) {
    event.respondWith(cacheFirst(request));
  }
});
