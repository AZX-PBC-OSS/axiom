import { servedApiBase } from '../served';
import { clearReceipt } from '../draft';
import { openQueueBackend } from './idb';
import { createSubmissionQueue } from './queue';
import type { QueueSnapshot, SubmissionQueue } from './queue';
import { connectReceipts, newClientId } from './receipt';
import type { ReceiptBridge } from './receipt';
import { sendQueuedSubmission } from './sender';
import { mountStatusLine, statusViewOf } from './status';
import type { QueueAvailability, ShellState } from './status';

/**
 * The host's offline bootstrap: one call from `main.tsx`, and nothing the application depends on.
 *
 * Three things are installed beside React rather than inside it:
 *
 * - the service worker that keeps the built shell (index, JavaScript, CSS) on the device and
 *   answers a navigation from that cache when the network is down;
 * - the submit queue that holds a record the device sealed offline and flushes it, in order,
 *   when a server is reachable again;
 * - the status line that tells the reader which of those is true.
 *
 * Every step fails into "online only". A browser with no service worker, a private window that
 * refuses one, a storage policy that refuses IndexedDB: the application is already rendered and
 * must not be taken down by the layer that was meant to improve it.
 */

const SHELL_TIMEOUT_MS = 10_000;

function isOnline(): boolean {
  return navigator.onLine;
}

function now(): Date {
  return new Date();
}

/**
 * The API root the offline shell records, or `undefined` for a static build.
 *
 * A page served offline must not ask a server for its record, but the same origin's queue still
 * has somewhere to send once the connection returns. The worker strips the served marker and
 * writes this one in its place; `servedApiBase()` does not read it, so the page stays on the
 * device's own record while the queue keeps the address it will need.
 */
function offlineApiBase(): string | undefined {
  const meta = document.querySelector('meta[name="axiom-offline-api"]');
  const content = meta?.getAttribute('content') ?? undefined;
  return content === undefined || content === '' ? undefined : content;
}

/**
 * Waits for the active worker to claim this page, so later requests are handled by it.
 *
 * The worker still serves the built shell from its versioned cache. It does not cache API
 * answers: an answer belongs to the session that asked, and the cache below is keyed by URL
 * alone. Offline reads are deliberately out of scope for this demo — the unmarked shell
 * evaluates the bundled artifact, and no server record is replayed from the device.
 */
async function waitForController(): Promise<void> {
  if (navigator.serviceWorker.controller !== null) return;
  await new Promise<void>((resolve) => {
    let timer = 0;
    const done = (): void => {
      navigator.serviceWorker.removeEventListener('controllerchange', done);
      window.clearTimeout(timer);
      resolve();
    };
    timer = window.setTimeout(done, SHELL_TIMEOUT_MS);
    navigator.serviceWorker.addEventListener('controllerchange', done, { once: true });
  });
}

/** Registers the worker; answers the shell state the status line paints. */
async function registerWorker(): Promise<ShellState> {
  // The worker is emitted by the production build; a dev server has no `/sw.js`, and asking for
  // one would only register a 404. The status line says online-only rather than pretending.
  if (!import.meta.env.PROD) return 'unavailable';
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return 'unavailable';
  try {
    await navigator.serviceWorker.register('/sw.js', {
      scope: '/',
      updateViaCache: 'none',
    });
    const ready = await Promise.race([
      navigator.serviceWorker.ready.then(() => 'ready' as const),
      new Promise<'timeout'>((resolve) => {
        window.setTimeout(() => resolve('timeout'), SHELL_TIMEOUT_MS);
      }),
    ]);
    if (ready === 'timeout') return 'unavailable';
    await waitForController();
    return 'ready';
  } catch {
    return 'unavailable';
  }
}

/**
 * Starts the offline layer. It never throws into the application's startup path.
 */
export function startOfflineSupport(): void {
  try {
    let engine: SubmissionQueue | undefined;
    const removeFromDevice = async (): Promise<void> => {
      const queue = engine;
      if (queue === undefined) return;
      // The line's action removes only what it is reporting: terminal refusals and rows this
      // build could not read. A record still waiting to send is not silently cancelled.
      const failed = queue.snapshot().entries.filter((entry) => entry.status === 'failed');
      for (const entry of failed) {
        await queue.discard(entry.clientId);
        // A failed entry's receipt is the same record; removing the row without it would leave
        // the report on the device under another key.
        clearReceipt(entry.fixture, entry.reportHash);
      }
      await queue.discardQuarantined();
    };
    const status = mountStatusLine({
      onRemoveFromDevice: () => {
        void removeFromDevice();
      },
    });
    const apiBase = servedApiBase() ?? offlineApiBase();
    let shell: ShellState = 'pending';
    let queueState: QueueAvailability = apiBase === undefined ? 'absent' : 'pending';
    let snapshot: QueueSnapshot = {
      online: isOnline(),
      pending: 0,
      failed: 0,
      unreadable: 0,
      flushing: undefined,
      entries: [],
      quarantined: [],
    };
    let bridge: ReceiptBridge | undefined;
    let bridgeSyncScheduled = false;

    const repaint = (): void => {
      status.update(statusViewOf(snapshot, shell, queueState));
    };
    const syncBridge = (): void => {
      if (bridgeSyncScheduled) return;
      bridgeSyncScheduled = true;
      queueMicrotask(() => {
        bridgeSyncScheduled = false;
        bridge?.sync();
      });
    };

    if (apiBase !== undefined) {
      void openQueueBackend()
        .then((backend) => {
          if (backend === undefined) {
            queueState = 'unavailable';
            repaint();
            return;
          }
          engine = createSubmissionQueue({
            backend,
            sender: (entry) => sendQueuedSubmission(apiBase, entry),
            now,
            isOnline,
            newToken: newClientId,
            schedule: (run, delayMs) => {
              window.setTimeout(run, delayMs);
            },
            onChange: (next) => {
              snapshot = next;
              repaint();
              syncBridge();
            },
            onSending: syncBridge,
            onSent: (entry, report) => {
              bridge?.upgrade(entry, report);
            },
            onFailed: syncBridge,
            onRetry: syncBridge,
          });
          bridge = connectReceipts({
            queue: engine,
            apiBase,
            isOnline,
            now,
            createClientId: newClientId,
          });
          queueState = 'ready';
          repaint();
          void engine.start().catch(() => {
            bridge?.disconnect();
            bridge = undefined;
            queueState = 'unavailable';
            repaint();
          });
        })
        .catch(() => {
          queueState = 'unavailable';
          repaint();
        });
    }

    window.addEventListener('online', () => {
      snapshot = { ...snapshot, online: true, flushing: undefined };
      repaint();
      void engine?.online();
    });
    window.addEventListener('offline', () => {
      snapshot = { ...snapshot, online: false, flushing: undefined };
      repaint();
      engine?.offline();
    });

    repaint();
    void registerWorker().then((state) => {
      shell = state;
      repaint();
    });
  } catch {
    // The application is not the offline layer's to break. A host that reaches here still
    // renders and still talks to its API; it simply has no offline copy.
  }
}
