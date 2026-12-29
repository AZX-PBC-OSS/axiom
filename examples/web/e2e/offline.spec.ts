import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  actAs,
  goToStep,
  goToLastStep,
  input,
  openFixture,
  openSettings,
  submitControl,
} from './journeys.js';

/**
 * **The offline story the product claims.**
 *
 * The store layer was already proven in isolation; these cases prove the host: the built shell
 * is on the device, a reload with no network paints the form and its draft, a submission sealed
 * offline waits in a queue, and a lost response is retried without creating a second record.
 */

const STATUS = '[data-offline-status]';
const QUEUE_LINE = '[data-queue-receipt]';

async function shellReady(page: Page): Promise<void> {
  await expect(page.locator(STATUS)).toHaveAttribute('data-offline-shell', 'ready');
}

async function openRequestInfoOffline(page: Page): Promise<void> {
  await openSettings(page);
  await page.locator('#fixture-select').selectOption('request-info');
  await expect(page.locator('[data-served="failed"]')).toBeVisible();
  await page.locator('[data-open-offline]').click();
  await expect(page.locator('[data-render-tree]')).toBeVisible();
}

async function recordCount(page: Page, fixture: string): Promise<number> {
  const response = await page.request.get(`/api/records?fixture=${encodeURIComponent(fixture)}`);
  const body: unknown = await response.json();
  if (
    typeof body !== 'object' ||
    body === null ||
    !Array.isArray((body as { records?: unknown }).records)
  ) {
    throw new Error('the records endpoint did not answer a list');
  }
  return (body as { records: readonly unknown[] }).records.length;
}

test.describe('the offline host', () => {
  test('reloads the app offline and finds the form and its draft', async ({ page, context }) => {
    await openFixture(page, 'signup');
    await page.locator('[data-binding="f_email"] input').fill('draft@example.com');
    await page.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(page.locator('[data-draft="saved"]')).toBeVisible();

    // The shell must be installed before the network goes away; the status line names that fact.
    await shellReady(page);

    // One versioned cache, named by this build, holds the shell; an older version is not left.
    const caches = await page.evaluate(async () =>
      (await window.caches.keys()).filter((name) => name.startsWith('axiom-example-web:')),
    );
    expect(caches).toHaveLength(1);

    await context.setOffline(true);
    await page.reload();

    await expect(page.locator('[data-render-tree]')).toBeVisible();
    await expect(page.locator('[data-binding="f_email"] input')).toHaveValue('draft@example.com');
    await expect(page.locator(STATUS)).toContainText('Offline');
  });

  test('queues an offline submission and flushes it when the connection returns', async ({
    page,
    context,
  }) => {
    await openFixture(page, 'signup');
    const before = await recordCount(page, 'request-info');
    await context.setOffline(true);
    await openRequestInfoOffline(page);

    await submitControl(page).click();
    await expect(page.locator('[data-receipt]')).toBeVisible();
    await expect(page.locator('[data-report-origin]')).toHaveAttribute(
      'data-report-origin',
      'offline',
    );
    await expect(page.locator(QUEUE_LINE)).toHaveAttribute('data-queue-receipt', 'queued');
    // The queued fact is painted inside the receipt itself (a pseudo-element over the receipt's
    // queue attributes), not only in the device line.
    const receiptMessage = await page
      .locator('[data-receipt]')
      .evaluate((element) => getComputedStyle(element, '::after').content);
    expect(receiptMessage).toContain('The submission will be sent when the connection returns.');
    // The line is reachable without Settings, names the state and the count, and never says
    // "Ready" while a record is still waiting.
    await expect(page.locator(STATUS)).toContainText('Offline · 1 waiting to send');
    await expect(page.locator(STATUS)).not.toContainText('Ready');

    await context.setOffline(false);
    await expect(page.locator('[data-report-origin]')).toHaveAttribute(
      'data-report-origin',
      'server',
    );
    await expect(page.locator(STATUS)).toContainText('All sent');
    await expect(page.locator(QUEUE_LINE)).toHaveAttribute('data-queue-receipt', 'sent');
    // One queued submission is one stored record: the flush is not a second write and the
    // reload is not a third.
    expect(await recordCount(page, 'request-info')).toBe(before + 1);
  });

  test('states its progress through a queue of two', async ({ page, context }) => {
    await openFixture(page, 'signup');
    await context.setOffline(true);
    await openRequestInfoOffline(page);

    // The same record, submitted twice. The two receipts carry the same offline report hash, so
    // this also proves the queue associates each receipt with its own client id rather than
    // dropping the second submission as a duplicate of the first.
    await submitControl(page).click();
    await expect(page.locator('[data-receipt]')).toBeVisible();
    await expect(page.locator(QUEUE_LINE)).toHaveAttribute('data-queue-receipt', 'queued');
    await page.locator('[data-start-another]').click();
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    await submitControl(page).click();
    await expect(page.locator('[data-receipt]')).toBeVisible();
    await expect(page.locator(STATUS)).toContainText('Offline · 2 waiting to send');

    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    await page.route(/\/api\/queue\/submissions(\?.*)?$/, async (route) => {
      if (first) {
        first = false;
        await held;
      }
      await route.continue();
    });

    await context.setOffline(false);
    await expect(page.locator(STATUS)).toContainText('Sending 1 of 2');
    release();
    await expect(page.locator(STATUS)).toContainText('All sent');
  });

  test('retries a lost response once and keeps a single server record', async ({
    page,
    context,
  }) => {
    await openFixture(page, 'signup');
    const before = await recordCount(page, 'request-info');
    await context.setOffline(true);
    await openRequestInfoOffline(page);

    await submitControl(page).click();
    await expect(page.locator('[data-receipt]')).toBeVisible();
    await expect(page.locator(QUEUE_LINE)).toHaveAttribute('data-queue-receipt', 'queued');
    const clientId = await page
      .locator('[data-queue-client-id]')
      .getAttribute('data-queue-client-id');
    if (clientId === null) throw new Error('the queued receipt states no client id');

    // The first attempt reaches the server — which seals the record — and then the response is
    // lost. The page must retry the same client id, and the server must answer the replay with
    // the record it already holds.
    let attempts = 0;
    await page.route(/\/api\/queue\/submissions(\?.*)?$/, async (route) => {
      attempts += 1;
      if (attempts === 1) {
        await route.fetch();
        await route.abort('failed');
        return;
      }
      await route.continue();
    });

    await context.setOffline(false);
    await expect(page.locator('[data-report-origin]')).toHaveAttribute(
      'data-report-origin',
      'server',
    );
    await expect(page.locator(STATUS)).toContainText('All sent');
    expect(attempts).toBe(2);

    const held = await page.request.get(`/api/queue/submissions/${encodeURIComponent(clientId)}`);
    const body: unknown = await held.json();
    if (typeof body !== 'object' || body === null)
      throw new Error('the queue endpoint answered nothing');
    expect((body as { record?: unknown }).record).not.toBeNull();
    const after = await recordCount(page, 'request-info');
    expect(after - before).toBe(1);
  });

  test('seals an interactive submission once when its response is lost', async ({ page }) => {
    await openFixture(page, 'signup');
    const before = await recordCount(page, 'signup');
    await input(page, 'f_full_name').fill('Grace Hopper');
    await input(page, 'f_email').fill('grace@example.com');

    // The interactive request reaches the server — which seals the record — and then the
    // response is lost before the page reads it. The device must fall back to an offline
    // receipt carrying the client id the request already sent, and the queue flush must be
    // answered as a replay of the record the server already holds. The flush is held until the
    // fallback has been observed, so the journey never races its own assertions.
    let interactiveAttempts = 0;
    let clientId: string | undefined;
    await page.route(/\/api\/fixtures\/signup\/submissions(\?.*)?$/, async (route) => {
      interactiveAttempts += 1;
      const body = route.request().postDataJSON() as { clientId?: unknown };
      clientId = typeof body['clientId'] === 'string' ? body['clientId'] : undefined;
      const sealed = await route.fetch();
      expect(sealed.status()).toBe(200);
      expect(await sealed.json()).toMatchObject({ duplicate: false });
      await route.abort('failed');
    });
    let flushClientId: string | undefined;
    let release: () => void = () => undefined;
    const flushHeld = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(/\/api\/queue\/submissions(\?.*)?$/, async (route) => {
      const body = route.request().postDataJSON() as { clientId?: unknown };
      flushClientId = typeof body['clientId'] === 'string' ? body['clientId'] : undefined;
      await flushHeld;
      await route.continue();
    });

    try {
      await submitControl(page).click();
      await expect(page.locator('[data-receipt]')).toBeVisible();
      await expect(page.locator('[data-report-origin]')).toHaveAttribute(
        'data-report-origin',
        'offline',
      );
      await expect(page.locator(QUEUE_LINE)).toHaveAttribute('data-queue-receipt', 'queued');
      if (typeof clientId !== 'string') {
        throw new Error('the interactive request sent no client id');
      }
      await expect(page.locator('[data-receipt-client-id]')).toHaveAttribute(
        'data-receipt-client-id',
        clientId,
      );
      await expect(page.locator(QUEUE_LINE)).toHaveAttribute('data-queue-client-id', clientId);
    } finally {
      // A failed fallback assertion must not leave the intercepted flush pending past teardown.
      release();
    }
    await expect(page.locator('[data-report-origin]')).toHaveAttribute(
      'data-report-origin',
      'server',
    );
    await expect(page.locator(STATUS)).toContainText('All sent');
    await expect(page.locator(QUEUE_LINE)).toHaveAttribute('data-queue-receipt', 'sent');
    // The retry belongs to the queue under the one minted id: the interactive route is never
    // asked again, and the flush is not a second intent.
    expect(interactiveAttempts).toBe(1);
    expect(flushClientId).toBe(clientId);

    expect(await recordCount(page, 'signup')).toBe(before + 1);
    const held = await page.request.get(`/api/queue/submissions/${encodeURIComponent(clientId)}`);
    const heldBody: unknown = await held.json();
    if (typeof heldBody !== 'object' || heldBody === null)
      throw new Error('the queue endpoint answered nothing');
    expect((heldBody as { record?: unknown }).record).not.toBeNull();

    // A reload after the flush opens the attested receipt and seals nothing new.
    await page.reload();
    await expect(page.locator('[data-receipt]')).toBeVisible();
    await expect(page.locator('[data-report-origin]')).toHaveAttribute(
      'data-report-origin',
      'server',
    );
    expect(await recordCount(page, 'signup')).toBe(before + 1);
  });

  test('never serves one principal the API answer cached for another', async ({
    page,
    context,
  }) => {
    await openFixture(page, 'signup', 'withheld');
    await shellReady(page);
    // The page makes the record request while its worker controls it; that is the request a
    // URL-keyed API cache would have stored.
    await page.evaluate(async () => {
      await fetch('/api/fixtures/signup').then((response) => response.text());
    });

    const apiCacheKeys = await page.evaluate(async () => {
      const names = (await window.caches.keys()).filter((name) =>
        name.startsWith('axiom-example-web:'),
      );
      const keys: string[] = [];
      for (const name of names) {
        const cache = await window.caches.open(name);
        for (const request of await cache.keys()) keys.push(new URL(request.url).pathname);
      }
      return keys.filter((path) => path.startsWith('/api/'));
    });
    // No API response is cacheable: an answer belongs to the session that asked, and a cache is
    // keyed by URL alone.
    expect(apiCacheKeys).toEqual([]);

    await actAs(page, 'auditor');
    await context.setOffline(true);
    const replay = await page.evaluate(async () => {
      try {
        const response = await fetch('/api/fixtures/signup');
        return { reached: true, body: await response.text() };
      } catch {
        return { reached: false, body: '' };
      }
    });
    // The auditor is never handed the withheld principal's record from a cache hit.
    expect(replay.body).not.toContain('ada@example.com');
  });

  test('flushes a queued record as the principal it was queued under', async ({
    page,
    context,
    playwright,
  }) => {
    const baseURL = test.info().project.use.baseURL;
    if (typeof baseURL !== 'string') throw new Error('the lane states no base URL');

    await openFixture(page, 'signup', 'withheld');
    await shellReady(page);
    await context.setOffline(true);
    await openRequestInfoOffline(page);
    await submitControl(page).click();
    await expect(page.locator('[data-receipt]')).toBeVisible();
    await expect(page.locator(QUEUE_LINE)).toHaveAttribute('data-queue-receipt', 'queued');
    const clientId = await page
      .locator('[data-queue-client-id]')
      .getAttribute('data-queue-client-id');
    if (clientId === null) throw new Error('the queued receipt states no client id');

    // Another tab in the same browser changes the shared session cookie while this record waits.
    const second = await context.newPage();
    try {
      await actAs(second, 'default');
    } finally {
      await second.close();
    }

    await context.setOffline(false);
    await expect(page.locator(STATUS)).toContainText('All sent');

    const asWithheld = await playwright.request.newContext({ baseURL });
    const asDefault = await playwright.request.newContext({ baseURL });
    try {
      await asWithheld.post('/api/session', { data: { principal: 'withheld' } });
      await asDefault.post('/api/session', { data: { principal: 'default' } });
      const held = (await (
        await asWithheld.get(`/api/queue/submissions/${encodeURIComponent(clientId)}`)
      ).json()) as { record: { principal: string } | null };
      expect(held.record?.principal).toBe('withheld');

      const alien = (await (
        await asDefault.get(`/api/queue/submissions/${encodeURIComponent(clientId)}`)
      ).json()) as { record: unknown };
      expect(alien.record).toBeNull();
    } finally {
      await asWithheld.dispose();
      await asDefault.dispose();
    }
  });

  test('an assessment crosses an offline reload and flushes to exactly one record', async ({
    page,
    context,
  }) => {
    await openFixture(page, 'site-visit');
    await shellReady(page);
    const before = await recordCount(page, 'site-visit');

    // Answer while the server is reachable, and keep the answer on this device.
    await page.locator('[data-binding="f_assessment_ref"] input').fill('REF-OFFLINE-7');
    await page.getByRole('button', { name: 'Save draft', exact: true }).click();
    await expect(page.locator('[data-draft="saved"]')).toBeVisible();

    // The network goes away, and a reload still paints the form and the answer the device kept.
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    await expect(page.locator('[data-binding="f_assessment_ref"] input')).toHaveValue(
      'REF-OFFLINE-7',
    );

    // Answer more with no network: move to Measures and change a row's quantity.
    await goToStep(page, 'Measures');
    const first = page.locator('[data-records="f_measures"] [data-row]').first();
    const quantity = first.locator('[data-binding="f_quantity"] input');
    await quantity.fill('26');
    await quantity.blur();
    await goToLastStep(page);

    // Submit with no network: the device seals a receipt and queues the record.
    await submitControl(page).click();
    await expect(page.locator('[data-receipt]')).toBeVisible();
    await expect(page.locator('[data-report-origin]')).toHaveAttribute(
      'data-report-origin',
      'offline',
    );
    await expect(page.locator(QUEUE_LINE)).toHaveAttribute('data-queue-receipt', 'queued');
    const clientId = await page
      .locator('[data-queue-client-id]')
      .getAttribute('data-queue-client-id');
    if (clientId === null) throw new Error('the queued receipt states no client id');

    // The connection returns; the queue flushes the one record and the receipt is the server's.
    await context.setOffline(false);
    await expect(page.locator('[data-report-origin]')).toHaveAttribute(
      'data-report-origin',
      'server',
    );
    await expect(page.locator(STATUS)).toContainText('All sent');
    const after = await recordCount(page, 'site-visit');
    expect(after - before).toBe(1);

    // A reload after the flush opens the attested receipt and still finds one record: the
    // queued entry is not replayed as a second submission.
    const held = await page.request.get(`/api/queue/submissions/${encodeURIComponent(clientId)}`);
    const heldBody = (await held.json()) as { record?: { id: string } | null };
    expect(heldBody.record).not.toBeNull();
    await page.reload();
    await expect(page.locator('[data-receipt]')).toBeVisible();
    await expect(page.locator('[data-report-origin]')).toHaveAttribute(
      'data-report-origin',
      'server',
    );
    expect(await recordCount(page, 'site-visit')).toBe(after);
  });
});
