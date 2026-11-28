import { expect, test } from '@playwright/test';
import { WEB_ORIGIN } from '../support/origins.js';
import { openFixture, openSessionSettings, receiptHash, submitControl } from '../support/web.js';

/**
 * **The contractor on a flying visit.**
 *
 * Load once somewhere with signal, then keep working with none: open a form, fill it, keep a
 * draft, and submit. The claims are the offline promise the product makes — an artifact that opens
 * with no network, a draft that outlives a reload, and a submission that either queues or is
 * sealed on the device and reconciled later.
 *
 * The two cases that used to be `test.fail` are ordinary claims now: the built shell is installed
 * on the device, and a submission sealed with no network is queued and reconciled when the
 * connection returns.
 */
test.use({
  baseURL: WEB_ORIGIN,
  viewport: { width: 390, height: 844 },
  hasTouch: true,
});

test.describe('a contractor working offline', () => {
  test('the bundled artifact opens offline with no network request', async ({ page }) => {
    // Load once while the connection exists.
    await openFixture(page, 'signup');

    // Then the network goes away and the next form is opened from the app the device holds.
    await page.context().setOffline(true);
    await openSessionSettings(page);
    await page.locator('#fixture-select').selectOption('request-info');
    await expect(page.locator('[data-served="failed"]')).toBeVisible();

    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));

    // The product's door out of the failure branch is the bundled artifact.
    await page.locator('[data-open-offline]').click();
    await expect(page.locator('.workspace')).toHaveAttribute('data-offline', 'true');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    await expect(page.locator('[data-binding]').first()).toBeVisible();

    // Opening the artifact issued no request: the bundled seed was already in the bundle.
    expect(requests).toEqual([]);
  });

  test('the failure branch is a door, not a dead end', async ({ page }) => {
    await openFixture(page, 'signup');
    await page.context().setOffline(true);
    await openSessionSettings(page);
    await page.locator('#fixture-select').selectOption('request-info');

    await expect(page.locator('[data-served="failed"]')).toBeVisible();
    await expect(page.locator('[data-open-offline]')).toBeVisible();
  });

  test('a draft survives a reload while the app is available', async ({ page }) => {
    await openFixture(page, 'signup');
    await page.locator('[data-binding="f_email"] input').fill('draft@example.com');
    await page.locator('[data-save-draft]').click();
    await expect(page.locator('[data-draft="saved"]')).toBeVisible();

    await page.reload();
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    await expect(page.locator('[data-binding="f_email"] input')).toHaveValue('draft@example.com');
  });

  test('an offline submission is evaluated and sealed on the device', async ({ page }) => {
    await openFixture(page, 'signup');
    await page.context().setOffline(true);
    await openSessionSettings(page);
    await page.locator('#fixture-select').selectOption('request-info');
    await page.locator('[data-open-offline]').click();
    await expect(page.locator('[data-render-tree]')).toBeVisible();

    await expect(submitControl(page)).toBeEnabled();
    await submitControl(page).click();

    const receipt = page.locator('[data-receipt]');
    await expect(receipt).toBeVisible();
    await expect(page.locator('[data-report-origin]')).toHaveAttribute(
      'data-report-origin',
      'offline',
    );
    await expect(page.locator('[data-receipt-verdict]')).toHaveAttribute(
      'data-receipt-verdict',
      'DEFERRED',
    );
    await receiptHash(page);
  });

  test('reloads the app offline and finds the draft', async ({ page }) => {
    await openFixture(page, 'signup');
    await page.locator('[data-binding="f_email"] input').fill('draft@example.com');
    await page.locator('[data-save-draft]').click();
    await expect(page.locator('[data-draft="saved"]')).toBeVisible();
    // The shell has to be on the device before the network goes away.
    await expect(page.locator('[data-offline-status]')).toHaveAttribute(
      'data-offline-shell',
      'ready',
    );

    await page.context().setOffline(true);
    await page.reload();

    await expect(page.locator('[data-render-tree]')).toBeVisible();
    await expect(page.locator('[data-binding="f_email"] input')).toHaveValue('draft@example.com');
  });

  test('queues an offline submission and flushes it when the connection returns', async ({
    page,
  }) => {
    await openFixture(page, 'signup');
    await page.context().setOffline(true);
    await openSessionSettings(page);
    await page.locator('#fixture-select').selectOption('request-info');
    await page.locator('[data-open-offline]').click();
    await expect(page.locator('[data-render-tree]')).toBeVisible();

    await submitControl(page).click();
    await expect(page.locator('[data-receipt]')).toBeVisible();
    await expect(page.locator('[data-report-origin]')).toHaveAttribute(
      'data-report-origin',
      'offline',
    );
    await expect(page.locator('[data-queue-receipt]')).toHaveAttribute(
      'data-queue-receipt',
      'queued',
    );
    await expect(page.locator('[data-offline-status]')).toContainText('1 waiting to send');

    // Back on the network: a queued submission is flushed and the server seals the record.
    await page.context().setOffline(false);
    await expect(page.locator('[data-report-origin]')).toHaveAttribute(
      'data-report-origin',
      'server',
    );
  });
});
