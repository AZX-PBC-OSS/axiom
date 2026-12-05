import { expect, test } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';
import { openFixture, openSettings } from './journeys.js';

/**
 * Capture in a real browser: a signature stroke, a photo, a scanned barcode and a recording.
 *
 * The photo journey has two contexts. The granted one uses Playwright's fake camera (the config
 * passes `--use-fake-device-for-media-stream`) and `grantPermissions(['camera'])`; the denied
 * one replaces `getUserMedia` before any page script runs, because the fake UI switch would
 * otherwise turn a denial into a grant. Both assert the visible guidance and the file picker,
 * which is the alternative the panel keeps in every refusal.
 *
 * The capture fixture (`/?fixture=capture`) is the page whose host ports answer `scanBarcode` and
 * `captureMedia`, so the barcode dialog and the audio panel are driven through the same code the
 * application uses. The recording journey has the fake microphone for the same reason the photo
 * journey has the fake camera, and it proves bytes crossed the boundary: the stored reference the
 * control writes is read back from the server's media route into an inline `<audio controls>`
 * player.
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

  test('paints the live preview as a recess, not as the page ink in the dark scheme', async ({
    page,
  }) => {
    await openPhotoDialog(page);
    const dialog = page.locator('dialog[data-capture-dialog="media"]');
    await dialog.getByRole('button', { name: 'Use camera', exact: true }).click();
    const video = dialog.locator('video.ax-capture__live');
    await expect(video).toBeVisible();

    const painted = await page.evaluate(() => {
      document.documentElement.setAttribute('data-ax-scheme', 'dark');
      const preview = document.querySelector('video.ax-capture__live');
      const root = getComputedStyle(document.documentElement);
      return {
        background: preview === null ? '' : getComputedStyle(preview).backgroundColor,
        ink: root.getPropertyValue('--ax-fg').trim(),
        surface2: root.getPropertyValue('--ax-surface-2').trim(),
      };
    });
    // A preview painted with the page ink is a white rectangle flashing in the dark scheme: the
    // frame is a recess the video draws over, so it takes the second surface step.
    expect(painted.background).not.toBe('rgb(255, 255, 255)');
    expect(painted.ink).not.toBe(painted.surface2);
    expect(painted.background).toBe('rgb(29, 29, 32)');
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

/** The capture fixture's form, once the demo session has opened and the renderer has painted. */
async function openCaptureFixture(page: Page): Promise<void> {
  await page.goto('/?fixture=capture');
  await expect(page.locator('[data-render-tree]')).toBeVisible();
}

test('the capture panel speaks the page’s language', async ({ page }) => {
  await openFixture(page, 'request-info');
  await openSettings(page);
  await page
    .getByRole('navigation', { name: 'Language' })
    .getByRole('button', { name: 'es' })
    .click();

  const signature = page.locator('[data-binding="f_signature"]');
  await signature.getByRole('button', { name: /^Firmar /u }).click();
  const dialog = page.locator('dialog[data-capture-dialog="signature"]');
  await expect(dialog).toBeVisible();
  // The panel is host UI outside the renderer, so its own words come from the page's locale
  // rather than the module default: the Spanish title and cancel are the proof.
  await expect(dialog.getByRole('heading', { level: 2 })).toHaveText('Añadir una firma');
  await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeVisible();
});

test('a barcode is scanned through the host dialog and written to the field', async ({ page }) => {
  await openCaptureFixture(page);
  const control = page.locator('[data-binding="f_asset_code"]');
  await control.getByRole('button', { name: 'Scan barcode for Asset barcode' }).click();

  const dialog = page.locator('dialog[data-capture-dialog="barcode"]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { level: 2 })).toHaveText(
    'Scan barcode for Asset barcode',
  );
  // The presets are the codes an equipment label carries, chosen by the code itself.
  await dialog.getByRole('radio', { name: 'FRN-4471-A' }).check();
  await dialog.getByRole('button', { name: 'Use this code' }).click();
  await expect(dialog).toBeHidden();
  await expect(control.locator('input')).toHaveValue('FRN-4471-A');
});

test('a custom code typed into the host dialog is written to the field', async ({ page }) => {
  await openCaptureFixture(page);
  const control = page.locator('[data-binding="f_asset_code"]');
  await control.getByRole('button', { name: 'Scan barcode for Asset barcode' }).click();

  const dialog = page.locator('dialog[data-capture-dialog="barcode"]');
  await dialog.getByLabel('Code from the label').fill('CUSTOM-777');
  await dialog.getByRole('button', { name: 'Use this code' }).click();

  await expect(dialog).toBeHidden();
  await expect(control.locator('input')).toHaveValue('CUSTOM-777');
});

test('a cancelled scan keeps the code the reader already has', async ({ page }) => {
  await openCaptureFixture(page);
  const control = page.locator('[data-binding="f_asset_code"]');
  await control.locator('input').fill('TYPED-1234');

  const trigger = control.getByRole('button', { name: 'Scan barcode for Asset barcode' });
  await trigger.click();
  const dialog = page.locator('dialog[data-capture-dialog="barcode"]');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await expect(dialog).toBeHidden();
  await expect(control.locator('input')).toHaveValue('TYPED-1234');
  await expect(trigger).toBeFocused();
});

test('a deferred focus return does not steal the reader’s next destination', async ({ page }) => {
  await openCaptureFixture(page);
  const control = page.locator('[data-binding="f_asset_code"]');
  await control.getByRole('button', { name: 'Scan barcode for Asset barcode' }).click();
  const dialog = page.locator('dialog[data-capture-dialog="barcode"]');
  await expect(dialog).toBeVisible();
  const next = page.locator('[data-binding="f_site_note"] textarea');

  // Close and move on in one task, before the deferred return can run. A fast keyboard reader
  // can make the same ordering; the host must not drag focus back to the old trigger.
  await page.evaluate(() => {
    const cancel = document.querySelector(
      'dialog[data-capture-dialog="barcode"] .ax-button--secondary',
    );
    const destination = document.querySelector('[data-binding="f_site_note"] textarea');
    if (!(cancel instanceof HTMLButtonElement) || !(destination instanceof HTMLTextAreaElement)) {
      throw new Error('the capture fixture did not paint the close and destination controls');
    }
    cancel.click();
    destination.focus();
  });

  await expect(next).toBeFocused();
});

test('Escape answers the scan too, so the trigger is offered again', async ({ page }) => {
  await openCaptureFixture(page);
  const control = page.locator('[data-binding="f_asset_code"]');
  await control.getByRole('button', { name: 'Scan barcode for Asset barcode' }).click();
  const dialog = page.locator('dialog[data-capture-dialog="barcode"]');
  await expect(dialog).toBeVisible();

  // Escape is the browser's own cancel, and the dialog answers the promise there rather than
  // letting the panel close unanswered. Without that the trigger would stay pending forever, so
  // the enabled trigger afterwards is the half of this case that matters.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(
    control.getByRole('button', { name: 'Scan barcode for Asset barcode' }),
  ).toBeEnabled();
});

test.describe('a granted microphone', () => {
  test.use({ permissions: ['microphone'] });

  test('records an audio note, stores it, and plays it back inline', async ({ page }) => {
    await openCaptureFixture(page);
    const control = page.locator('[data-binding="f_voice_note"]');
    await control.getByRole('button', { name: 'Attach file' }).click();
    const dialog = page.locator('dialog[data-capture-dialog="media"]');
    await expect(dialog).toBeVisible();

    // The declaration accepts `audio/*`, so the panel opens on the microphone rather than the
    // camera or the file picker alone.
    await dialog.getByRole('button', { name: 'Use microphone', exact: true }).click();
    await dialog.getByRole('button', { name: 'Start recording' }).click();
    // The timer is the recording's own state: waiting for it to tick is waiting for bytes, not
    // for a clock, and a recording stopped before it moves is refused as empty.
    const timer = dialog.getByRole('timer');
    await expect(timer).toContainText(/0:0[1-9]/u);
    await dialog.getByRole('button', { name: 'Stop recording' }).click();

    const mediaResponse = page.waitForResponse(
      (response) => response.url().endsWith('/api/media') && response.request().method() === 'POST',
    );
    await expect(dialog.getByRole('button', { name: 'Use this recording' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Use this recording' }).click();
    const stored = await mediaResponse;
    expect(stored.status()).toBe(200);
    const body: unknown = await stored.json();
    expect(JSON.stringify(body)).toContain('"mime":"audio/');
    await expect(dialog).toBeHidden();

    // The host resolves the stored reference's bytes, so the capture plays back in the page.
    const player = control.locator('audio.ax-media-audio');
    await expect(player).toBeVisible();
    await expect(player).toHaveAttribute('controls', '');
    await expect(player).toHaveAttribute('src', /\/api\/media\/media_/u);
  });
});
