import { createRequire } from 'node:module';
import path from 'node:path';
import { build } from 'vite';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { ClosableOfflineStore, SubmissionEnvelope } from '@azx-pbc/axiom-runtime/cache';

/**
 * **The browser offline store, in a real Chromium.**
 *
 * The adapter's contract is proved in Node against fake-indexeddb; this lane proves the same door
 * in the browser engine a host actually runs, across two tabs of one origin. The harness is
 * intercepted, not built into the application: the page imports the built `dist` of
 * `@azx-pbc/axiom-web/offline` through Playwright's route interception, so the shipped bytes are
 * what runs and `examples/web/src` gains no test-only backdoor.
 *
 * The cases are the browser's own: two pages racing for one claim, a reload finding what the
 * previous page committed, an active token that refuses a second claim, a stale claim reopened by
 * its host timestamp, the version-change release a browser requires before another tab may
 * upgrade, and the refusal a newer schema earns.
 */

const APP_ROOT = path.resolve(import.meta.dirname, '..');
const HARNESS_PATH = '/__axiom_offline__/harness.html';
const DOOR_PATH = '/__axiom_offline__/door.js';
const DATABASE = 'axiom.example.offline.e2e';
const AT = '2026-09-01T09:00:00.000Z';

/** The door's runtime export surface, as the harness page receives it. */
interface OfflineDoor {
  readonly openIndexedDbOfflineStore: (options: {
    readonly factory: IDBFactory;
    readonly databaseName?: string | undefined;
    readonly onVersionChange?: (() => void) | undefined;
  }) => Promise<ClosableOfflineStore>;
}

declare global {
  interface Window {
    offlineDoor?: OfflineDoor;
    offlineStores: { primary?: ClosableOfflineStore };
    offlineVersionChanges: number;
  }
}

const HARNESS_HTML = `<!doctype html>
<html lang="en">
  <body>
    <p data-harness="offline">the offline store harness</p>
    <script type="module">
      import { openIndexedDbOfflineStore } from '${DOOR_PATH}';
      window.offlineDoor = { openIndexedDbOfflineStore };
      window.offlineStores = {};
      window.offlineVersionChanges = 0;
    </script>
  </body>
</html>`;

const SUBMISSION: SubmissionEnvelope = {
  submissionId: 's_e2e',
  schemaId: 's_offline_e2e',
  schemaVersion: 1,
  artifactSha256: 'a'.repeat(64),
  reportId: 'report-s_e2e',
  reportHash: 'b'.repeat(64),
  payload: { values: { f_name: 'Ada' } },
  queuedAt: AT,
  principal: 'principal-e2e',
};

const EARLIER: SubmissionEnvelope = { ...SUBMISSION, submissionId: 's_earlier' };
const LATER: SubmissionEnvelope = {
  ...SUBMISSION,
  submissionId: 's_later',
  queuedAt: '2026-09-01T09:00:05.000Z',
};

let doorBundle = '';

test.beforeAll(async () => {
  // The door is resolved through the package's own exports map, so this lane bundles the built
  // module a host installs rather than a source path that only the workspace resolves.
  const appRequire = createRequire(path.join(APP_ROOT, 'package.json'));
  const entry = appRequire.resolve('@azx-pbc/axiom-web/offline');
  const result = await build({
    configFile: false,
    root: APP_ROOT,
    logLevel: 'error',
    build: {
      write: false,
      minify: false,
      target: 'es2022',
      lib: { entry, formats: ['es'], fileName: 'door' },
    },
  });
  const outputs = Array.isArray(result) ? result : 'output' in result ? [result] : [];
  const chunk = outputs
    .flatMap((output) => output.output)
    .find((member) => member.type === 'chunk');
  if (chunk === undefined || chunk.type !== 'chunk') {
    throw new Error('the offline door bundle emitted no module');
  }
  doorBundle = chunk.code;
});

test.beforeEach(async ({ context }) => {
  await context.route(`**${HARNESS_PATH}`, (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: HARNESS_HTML }),
  );
  await context.route(`**${DOOR_PATH}`, (route) =>
    route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: doorBundle }),
  );
});

/** Opens the harness page and waits for the module script to install the door. */
async function openHarness(page: Page): Promise<void> {
  await page.goto(HARNESS_PATH);
  await page.waitForFunction(() => window.offlineDoor !== undefined);
}

/** Opens the door over the browser's own IndexedDB factory and keeps the store on the page. */
async function openStore(page: Page, databaseName: string): Promise<void> {
  await page.evaluate(async (name) => {
    const door = window.offlineDoor;
    if (door === undefined) throw new Error('the offline harness did not load the door');
    window.offlineStores = {
      primary: await door.openIndexedDbOfflineStore({
        factory: indexedDB,
        databaseName: name,
        onVersionChange: () => {
          window.offlineVersionChanges += 1;
        },
      }),
    };
  }, databaseName);
}

/** Claims the next submission on one page. */
function claimOn(page: Page, claimant: string, claimToken: string, claimedAt: string) {
  return page.evaluate(
    async (details) => {
      const store = window.offlineStores.primary;
      if (store === undefined) throw new Error('the offline store is not open');
      return store.claimNext(details);
    },
    { claimant, claimToken, claimedAt },
  );
}

test.describe('the browser offline store', () => {
  test('claims one queued submission from exactly one of two pages and keeps it across a reload', async ({
    page,
    context,
  }) => {
    await openHarness(page);
    await openStore(page, DATABASE);
    const other = await context.newPage();
    await openHarness(other);
    await openStore(other, DATABASE);

    await page.evaluate(async (submission) => {
      const store = window.offlineStores.primary;
      if (store === undefined) throw new Error('the offline store is not open');
      await store.enqueue(submission);
    }, SUBMISSION);

    // Neither claim is awaited before the other is issued, so both pages reach the queue while
    // the other's transaction may still be open.
    const [first, second] = await Promise.all([
      claimOn(page, 'tab-a', 'token-a', '2026-09-01T09:00:01.000Z'),
      claimOn(other, 'tab-b', 'token-b', '2026-09-01T09:00:01.000Z'),
    ]);
    const claims = [first, second].filter((claim) => claim !== undefined);
    expect(claims).toHaveLength(1);
    const claim = claims[0];
    if (claim === undefined) throw new Error('neither page claimed the submission');
    expect(claim.submission.submissionId).toBe(SUBMISSION.submissionId);

    const winner = first === undefined ? other : page;
    await winner.evaluate(
      async ({ claimToken }) => {
        const store = window.offlineStores.primary;
        if (store === undefined) throw new Error('the offline store is not open');
        const sent = await store.markSent(claimToken, '2026-09-01T09:00:02.000Z');
        if (!sent) throw new Error('the winning claim could not be marked sent');
      },
      { claimToken: claim.claimToken },
    );

    // A reload starts a fresh document and a fresh connection over the same origin's IndexedDB.
    await page.reload();
    await openHarness(page);
    await openStore(page, DATABASE);
    const listed = await page.evaluate(async () => {
      const store = window.offlineStores.primary;
      if (store === undefined) throw new Error('the offline store is not open');
      return store.readSubmissions();
    });
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      status: 'sent',
      submission: { submissionId: SUBMISSION.submissionId },
      sentAt: '2026-09-01T09:00:02.000Z',
    });
  });

  test('refuses a second claim under an active token and reopens a stale one', async ({ page }) => {
    await openHarness(page);
    await openStore(page, DATABASE);
    await page.evaluate(
      async ({ earlier, later }) => {
        const store = window.offlineStores.primary;
        if (store === undefined) throw new Error('the offline store is not open');
        await store.enqueue(earlier);
        await store.enqueue(later);
      },
      { earlier: EARLIER, later: LATER },
    );

    const claim = await claimOn(page, 'worker', 'live-token', '2026-09-01T09:00:01.000Z');
    expect(claim?.submission.submissionId).toBe(EARLIER.submissionId);
    // The token already owns a claim, so it cannot take a second one.
    await expect(claimOn(page, 'worker', 'live-token', AT)).resolves.toBeUndefined();

    const outcome = await page.evaluate(async () => {
      const store = window.offlineStores.primary;
      if (store === undefined) throw new Error('the offline store is not open');
      const reopened = await store.reclaimStale({ staleBefore: '2026-09-01T09:00:30.000Z' });
      const deadToken = await store.markSent('live-token', '2026-09-01T09:00:31.000Z');
      const recovered = await store.claimNext({
        claimant: 'recovered-worker',
        claimToken: 'fresh-token',
        claimedAt: '2026-09-01T09:00:32.000Z',
      });
      return { reopened, deadToken, recovered };
    });
    expect(outcome.reopened).toEqual([EARLIER.submissionId]);
    expect(outcome.deadToken).toBe(false);
    expect(outcome.recovered?.submission.submissionId).toBe(EARLIER.submissionId);
    expect(outcome.recovered?.claimToken).toBe('fresh-token');
  });

  test('releases the store when another page upgrades the database', async ({ page, context }) => {
    await openHarness(page);
    await openStore(page, DATABASE);
    await page.evaluate(async (submission) => {
      const store = window.offlineStores.primary;
      if (store === undefined) throw new Error('the offline store is not open');
      await store.enqueue(submission);
    }, SUBMISSION);

    const other = await context.newPage();
    await openHarness(other);
    await other.evaluate(
      (name) =>
        new Promise<void>((resolve, reject) => {
          const request = indexedDB.open(name, 2);
          request.onupgradeneeded = () => {
            // The other page's upgrade; this case only needs it to complete.
          };
          request.onsuccess = () => {
            request.result.close();
            resolve();
          };
          request.onerror = () => {
            reject(request.error ?? new Error('the upgrading page could not open the database'));
          };
        }),
      DATABASE,
    );

    await expect.poll(() => page.evaluate(() => window.offlineVersionChanges)).toBe(1);
    const afterUpgrade = await page.evaluate(async () => {
      const store = window.offlineStores.primary;
      if (store === undefined) throw new Error('the offline store is not open');
      return store.readSubmissions().then(
        () => 'read',
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      );
    });
    expect(afterUpgrade).toContain('closed');
  });

  test('refuses a database a newer page has already written', async ({ page }) => {
    await openHarness(page);
    const outcome = await page.evaluate(async (name) => {
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(name, 2);
        request.onupgradeneeded = () => {
          request.result.createObjectStore('written_by_a_newer_build');
        };
        request.onsuccess = () => {
          request.result.close();
          resolve();
        };
        request.onerror = () => {
          reject(request.error ?? new Error('the newer database could not be written'));
        };
      });
      const door = window.offlineDoor;
      if (door === undefined) throw new Error('the offline harness did not load the door');
      return door.openIndexedDbOfflineStore({ factory: indexedDB, databaseName: name }).then(
        () => 'opened',
        (error: unknown) => (error instanceof DOMException ? error.name : String(error)),
      );
    }, DATABASE);
    expect(outcome).toBe('VersionError');
  });
});
