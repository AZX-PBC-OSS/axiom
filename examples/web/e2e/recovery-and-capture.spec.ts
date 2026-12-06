import { expect, test } from '@playwright/test';
import { committedValues, control, openFixture } from './journeys.js';

/**
 * Error recovery (collapsed section and cross-step wizard ErrorSummary jumps), composite blur
 * stability on address and coordinate editors, geolocation grant/denial, multi-attachment media
 * lists, and responsive SignatureCapture drawing/resize/undo/clear/upload at phone width.
 */

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

test.describe('error recovery and capture journeys', () => {
  test('auto-expands a collapsed section on ErrorSummary click and jumps across wizard steps', async ({
    page,
  }) => {
    // 1. Collapsed section (`Staff use`) on signup.
    await openFixture(page, 'signup');
    const staffToggle = page.getByRole('button', { name: /Show Staff use/ });
    await expect(staffToggle).toHaveAttribute('aria-expanded', 'false');

    // Expand, clear required Internal notes to create a failure, then collapse again.
    await staffToggle.click();
    await expect(page.getByRole('button', { name: /Hide Staff use/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    const staffNotes = control(page, 'f_staff_notes').locator('textarea');
    await staffNotes.fill('');
    await staffNotes.blur();
    await page.getByRole('button', { name: /Hide Staff use/ }).click();

    // Collapsed toggle shows the hidden error count badge, and clicking the ErrorSummary link
    // auto-expands the section and focuses the textarea.
    const collapsedToggle = page.getByRole('button', { name: /Show Staff use \(1\)/ });
    await expect(collapsedToggle).toHaveAttribute('aria-expanded', 'false');
    await page.locator('[data-error-summary] a', { hasText: 'Internal notes' }).first().click();
    await expect(page.getByRole('button', { name: /Hide Staff use/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await expect(staffNotes).toBeFocused();

    // 2. Multi-step wizard cross-step ErrorSummary jump on checkpoints fixture.
    await page.goto('/?fixture=checkpoints');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    await control(page, 'f_site_ref').locator('input').fill('SITE-1');
    await control(page, 'f_reading').locator('input').fill('12');
    await control(page, 'f_reading').locator('input').blur();
    await page.locator('[data-wizard-next]').click();
    await expect(page.locator('[data-step="step_details"]')).toBeVisible();

    // Go back to Step 1, make f_reading invalid, return to Step 2 via checkpoint button,
    // then click the Step 1 ErrorSummary link to jump straight back and focus f_reading.
    await page.locator('[data-wizard-back]').click();
    await expect(page.locator('[data-step="step_intake"]')).toBeVisible();
    await control(page, 'f_reading').locator('input').fill('-5');
    await control(page, 'f_reading').locator('input').blur();
    await page.locator('[data-stepper-step="step_details"]').click();
    await expect(page.locator('[data-step="step_details"]')).toBeVisible();

    await page.locator('[data-error-summary] a').first().click();
    await expect(page.locator('[data-step="step_intake"]')).toBeVisible();
    await expect(control(page, 'f_reading').locator('input')).toBeFocused();
  });

  test('guards composite blur on Address and commits once required members are filled', async ({
    page,
  }) => {
    await page.goto('/?fixture=controls&doc=address-capture');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    const home = control(page, 'f_home');
    const line1 = home.getByLabel(/Line 1/);
    const city = home.getByLabel(/City/);
    await line1.focus();
    await line1.fill('100 Market St');
    await city.focus();
    await expect(home.locator('.ax-error')).toHaveCount(0);
    await city.fill('San Francisco');
    await home.getByLabel(/Country/).selectOption('US');
    await expect
      .poll(async () => (await committedValues(page))['f_home'])
      .toEqual({ line1: '100 Market St', city: 'San Francisco', country: 'US' });
  });

  test.describe('granted browser geolocation', () => {
    test.use({
      permissions: ['geolocation'],
      geolocation: { latitude: 37.7749, longitude: -122.4194, accuracy: 12 },
    });

    test('populates Coordinate from granted browser geolocation', async ({ page }) => {
      await page.goto('/?fixture=controls&doc=coordinate-capture');
      await expect(page.locator('[data-render-tree]')).toBeVisible();
      const loc = control(page, 'f_here');
      await loc.getByRole('button', { name: /Use my location/ }).click();
      await expect(loc.locator('[data-position-status="granted"]')).toBeVisible();
      await expect
        .poll(async () => (await committedValues(page))['f_here'])
        .toEqual({ latitude: '37.7749', longitude: '-122.4194', accuracy: '12' });
    });
  });

  test('handles denied geolocation and manual Coordinate entry with inline range refusal', async ({
    page,
    context,
  }) => {
    await context.clearPermissions();
    await page.goto('/?fixture=controls&doc=coordinate-capture');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    const loc = control(page, 'f_here');
    await loc.getByRole('button', { name: /Use my location/ }).click();
    await expect(loc.locator('[data-position-status="denied"]')).toBeVisible();

    // Tabbing between latitude and longitude must not fire premature group blur.
    const lat = loc.getByLabel(/Latitude/);
    const lng = loc.getByLabel(/Longitude/);
    await lat.focus();
    await lat.fill('95');
    await lng.focus();
    await expect(loc.locator('[role="alert"]')).toContainText('-90');

    // Correct latitude and enter longitude manually.
    await lat.fill('51.5074');
    await lng.fill('-0.1278');
    await expect(loc.locator('[role="alert"]')).toHaveCount(0);
    await expect
      .poll(async () => (await committedValues(page))['f_here'])
      .toEqual({ latitude: '51.5074', longitude: '-0.1278' });
  });

  test('attaches multiple files to media_ref[] and removes one cleanly on site-evidence', async ({
    page,
  }) => {
    await openFixture(page, 'site-evidence');
    const photos = control(page, 'f_photos');
    const initialCount = await photos.locator('.ax-media-item').count();

    const attachOne = async (name: string): Promise<void> => {
      await photos.getByRole('button', { name: 'Attach file' }).click();
      const dialog = page.locator('dialog[data-capture-dialog="media"]');
      await expect(dialog).toBeVisible();
      const uploaded = page.waitForResponse(
        (response) =>
          response.url().endsWith('/api/media') && response.request().method() === 'POST',
      );
      await dialog.locator('input[type="file"]').setInputFiles({
        name,
        mimeType: 'image/png',
        buffer: PNG,
      });
      await dialog.getByRole('button', { name: 'Use this photo' }).click();
      expect((await uploaded).status()).toBe(200);
      await expect(dialog).toBeHidden();
    };

    await attachOne('site-a.png');
    await attachOne('site-b.png');
    await expect(photos.locator('.ax-media-item')).toHaveCount(initialCount + 2);

    // Remove the last attached photo and verify the remaining entries survive.
    await photos
      .locator('.ax-media-item')
      .last()
      .getByRole('button', { name: /^Remove /u })
      .click();
    await expect(photos.locator('.ax-media-item')).toHaveCount(initialCount + 1);
  });

  test('operates responsive SignatureCapture at 390x844 (short refusal, 2 strokes, undo, clear, upload)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openFixture(page, 'request-info');

    await control(page, 'f_signature')
      .getByRole('button', { name: /^Sign /u })
      .click();
    const dialog = page.locator('dialog[data-capture-dialog="signature"]');
    await expect(dialog).toBeVisible();

    const canvas = dialog.locator('canvas[data-signature-canvas]');
    await canvas.scrollIntoViewIfNeeded();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    if (box === null) return;
    // Canvas fits inside the 390px phone viewport and keeps its 8:3 aspect ratio.
    expect(box.width).toBeLessThanOrEqual(360);
    expect(Math.abs(box.width / box.height - 480 / 180)).toBeLessThan(0.15);

    // A tiny tap is refused as too short.
    await page.mouse.move(box.x + 20, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + 22, box.y + 20, { steps: 2 });
    await page.mouse.up();
    await dialog.getByRole('button', { name: 'Use this signature' }).click();
    await expect(dialog.getByRole('alert')).toBeVisible();

    // Clear, then draw 2 distinct strokes; Undo removes 1 while keeping signature drawn; Clear empties.
    await dialog.getByRole('button', { name: 'Clear' }).click();
    await page.mouse.move(box.x + 20, box.y + box.height * 0.4);
    await page.mouse.down();
    await page.mouse.move(box.x + 110, box.y + box.height * 0.45, { steps: 8 });
    await page.mouse.up();

    await page.mouse.move(box.x + 120, box.y + box.height * 0.6);
    await page.mouse.down();
    await page.mouse.move(box.x + 200, box.y + box.height * 0.55, { steps: 8 });
    await page.mouse.up();
    await expect(dialog.getByRole('status')).toContainText('Signature drawn.');

    // Resizing the viewport preserves the drawn strokes so Undo still leaves 1 stroke intact.
    await page.setViewportSize({ width: 640, height: 844 });
    await expect
      .poll(async () => (await canvas.boundingBox())?.width ?? 0)
      .toBeGreaterThan(box.width);

    await dialog.getByRole('button', { name: 'Undo' }).click();
    await expect(dialog.getByRole('status')).toContainText('Signature drawn.');

    await dialog.getByRole('button', { name: 'Clear' }).click();
    await expect(dialog.getByRole('status')).toContainText('Draw your signature above.');

    // Upload PNG signature alternative stores and binds the signature.
    await dialog.getByRole('radio', { name: 'Upload an image of your signature' }).check();
    await dialog.locator('input[type="file"]').setInputFiles({
      name: 'sig.png',
      mimeType: 'image/png',
      buffer: PNG,
    });
    await expect(dialog.getByRole('status')).toContainText('Signature drawn.');
    await dialog.getByRole('button', { name: 'Use this signature' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('[data-readonly="f_signature"]')).toContainText('Signed');
  });
});
