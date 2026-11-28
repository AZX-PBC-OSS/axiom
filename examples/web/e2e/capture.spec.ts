import { expect, test } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';
import { openFixture } from './journeys.js';

/**
 * Capture in a real browser: a signature stroke and a photo through the file input.
 *
 * The photo journey has two contexts. The granted one uses Playwright's fake camera (the config
 * passes `--use-fake-device-for-media-stream`) and `grantPermissions(['camera'])`; the denied
 * one replaces `getUserMedia` before any page script runs, because the fake UI switch would
 * otherwise turn a denial into a grant. Both assert the visible guidance and the file picker,
 * which is the alternative the panel keeps in every refusal.
 *
 * The signature journey proves bytes crossed the boundary: the media response names a stored id,
 * and the signer request carries that id rather than a device-guessed digest.
 */

/** A one-pixel PNG, the smallest valid image the server's content sniffer confirms. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

async function openPhotoDialog(page: Page): Promise<void> {
  await openFixture(page, 'site-evidence');
  const control = page.locator('[data-binding="f_cover_photo"]');
  await control.getByRole('button', { name: 'Attach file' }).click();
  await expect(page.locator('dialog[data-capture-dialog="media"]')).toBeVisible();
}

test('a photo chosen from the file picker is stored and written', async ({ page }) => {
  await openPhotoDialog(page);
  const dialog = page.locator('dialog[data-capture-dialog="media"]');
  const mediaResponse = page.waitForResponse(
    (response) => response.url().endsWith('/api/media') && response.request().method() === 'POST',
  );
  await dialog.locator('input[type="file"]').setInputFiles({
    name: 'evidence.png',
    mimeType: 'image/png',
    buffer: PNG,
  });
  await expect(dialog.getByRole('button', { name: 'Use this photo' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Use this photo' }).click();
  const stored = await mediaResponse;
  expect(stored.status()).toBe(200);
  const body: unknown = await stored.json();
  expect(typeof body).toBe('object');
  expect(JSON.stringify(body)).toContain('"id":"media_');
  await expect(dialog).toBeHidden();
  const control = page.locator('[data-binding="f_cover_photo"]');
  await expect(control.locator('.ax-media-line')).toContainText('PNG');
});

test.describe('a granted camera', () => {
  test.use({ permissions: ['camera'] });

  test('offers live capture and the file picker together, and stores the photo', async ({
    page,
  }) => {
    await openPhotoDialog(page);
    const dialog = page.locator('dialog[data-capture-dialog="media"]');
    // The file picker is one of the entry points in the same panel, before any prompt.
    await expect(dialog.locator('input[type="file"]')).toBeVisible();
    await dialog.getByRole('button', { name: 'Use camera', exact: true }).click();
    const video = dialog.locator('video.ax-capture__live');
    await expect(video).toBeVisible();
    const take = dialog.getByRole('button', { name: 'Take photo' });
    await expect(take).toBeEnabled();
    const mediaResponse = page.waitForResponse(
      (response) => response.url().endsWith('/api/media') && response.request().method() === 'POST',
    );
    await take.click();
    await expect(dialog.getByRole('button', { name: 'Use this photo' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Use this photo' }).click();
    expect((await mediaResponse).status()).toBe(200);
    await expect(dialog).toBeHidden();
    await expect(page.locator('[data-binding="f_cover_photo"] .ax-media-line')).toContainText(
      'JPEG',
    );
  });
});

test.describe('a denied camera', () => {
  test('states how to re-enable it and keeps the file path', async ({ browser }) => {
    const origin = `http://127.0.0.1:${process.env['PORT'] ?? '4173'}`;
    const context: BrowserContext = await browser.newContext({ baseURL: origin });
    await context.addInitScript(() => {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        configurable: true,
        value: () =>
          Promise.reject(new DOMException('Permission denied by the test', 'NotAllowedError')),
      });
    });
    const page = await context.newPage();
    try {
      await openPhotoDialog(page);
      const dialog = page.locator('dialog[data-capture-dialog="media"]');
      await dialog.getByRole('button', { name: 'Use camera', exact: true }).click();
      const alert = dialog.getByRole('alert');
      await expect(alert).toContainText('Camera access is blocked for this site');
      await expect(alert).toContainText('in your browser settings');
      await expect(dialog.getByRole('button', { name: 'Ask again' })).toBeVisible();
      await expect(dialog.locator('input[type="file"]')).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Use this photo' })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});

test('a drawn signature is stored and the signer binds its reference', async ({ page }) => {
  await openFixture(page, 'request-info');
  const signature = page.locator('[data-binding="f_signature"]');
  await signature.getByRole('button', { name: /^Sign /u }).click();
  const dialog = page.locator('dialog[data-capture-dialog="signature"]');
  await expect(dialog).toBeVisible();
  const canvas = dialog.locator('canvas[data-signature-canvas]');
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  if (box === null) return;
  const startX = box.x + 24;
  const startY = box.y + box.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 120, startY + 12, { steps: 12 });
  await page.mouse.up();
  await expect(dialog.getByRole('status')).toContainText('Signature drawn.');

  const mediaResponse = page.waitForResponse(
    (response) => response.url().endsWith('/api/media') && response.request().method() === 'POST',
  );
  const signatureRequest = page.waitForRequest(
    (request) => request.url().endsWith('/signature') && request.method() === 'POST',
  );
  const signatureResponse = page.waitForResponse(
    (response) => response.url().endsWith('/signature') && response.request().method() === 'POST',
  );
  await dialog.getByRole('button', { name: 'Use this signature' }).click();
  const media = (await (await mediaResponse).json()) as {
    readonly media?: { readonly id?: string };
  };
  expect(media.media?.id).toMatch(/^media_/u);
  const posted = await signatureRequest;
  const body = JSON.parse(posted.postData() ?? '{}') as { readonly mediaRefId?: string };
  expect(body.mediaRefId).toBe(media.media?.id);
  const signed = (await (await signatureResponse).json()) as {
    readonly signature?: { readonly mediaRefId?: string; readonly status?: string };
  };
  expect(signed.signature?.mediaRefId).toBe(media.media?.id);
  expect(signed.signature?.status).toBe('SIGNED');
  await expect(dialog).toBeHidden();
  await expect(page.locator('[data-readonly="f_signature"]')).toContainText('Signed');
});
