import { expect, test } from '@playwright/test';
import { WEB_ORIGIN } from '../support/origins.js';
import {
  actionBar,
  expectNoHorizontalOverflow,
  firstBinding,
  openFixture,
  openGallery,
  openSessionSettings,
  receiptHash,
  submitControl,
} from '../support/web.js';

/**
 * **The homeowner / member of the public.**
 *
 * A phone in one hand, one form to finish. The suite opens the gallery, chooses the intake form,
 * fails a validation rule, repairs it at the keyboard, submits, and reads the sealed receipt. The
 * structural claims — no sideways scroll, the first field above the fold, a submit within thumb
 * reach, a photo that blocks and then clears, a server failure with a door out — are asserted at
 * 390×844 because that is the viewport the persona actually holds.
 */
test.use({
  baseURL: WEB_ORIGIN,
  viewport: { width: 390, height: 844 },
  hasTouch: true,
});

test.describe('a member of the public on a phone', () => {
  test('the gallery offers the intake form and opens it', async ({ page }) => {
    await openGallery(page);

    const cards = page.locator('[data-fixture-card]');
    expect(await cards.count()).toBeGreaterThanOrEqual(10);

    const intake = page.locator('[data-fixture-open="intake-request"]');
    await expect(intake).toBeVisible();
    await intake.click();

    await expect(page.locator('[data-render-tree]')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Site request' })).toBeVisible();
  });

  test('nothing scrolls sideways at 390px', async ({ page }) => {
    await openGallery(page);
    await expectNoHorizontalOverflow(page);

    await openFixture(page, 'intake-request');
    await expectNoHorizontalOverflow(page);
  });

  test('the first field is visible without scrolling past session chrome', async ({ page }) => {
    await openFixture(page, 'intake-request');

    // The session controls are not in front of the form: the phone's app bar keeps them behind
    // `Menu` → `Settings`, so the closed disclosure's controls are not visible and the form starts
    // inside the first screen.
    await expect(page.locator('#fixture-select')).not.toBeVisible();
    const field = firstBinding(page);
    await expect(field).toBeInViewport();
    const box = await field.boundingBox();
    expect(box?.y ?? Number.POSITIVE_INFINITY).toBeLessThan(844);
  });

  test('the submit control is within thumb reach without scrolling the whole form', async ({
    page,
  }) => {
    await openFixture(page, 'intake-request');

    const bar = actionBar(page);
    await expect(bar).toBeInViewport();
    const submit = submitControl(page);
    await expect(submit).toBeVisible();
    await expect(submit).toBeEnabled();
    await expect(submit).toBeInViewport();
  });

  test('a validation error is announced and clears at the keystroke', async ({ page }) => {
    await openFixture(page, 'intake-request');

    const email = page.locator('[data-binding="f_requester_email"] input');
    await email.fill('not-an-address');
    await expect(page.getByRole('alert')).toContainText(/valid email address/i);

    // Still blocked while malformed.
    await expect(page.getByRole('alert')).toHaveCount(1);

    // The repair is read on the same keystroke: no submit, no blur, no round trip.
    await email.fill('amara@example.com');
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('a completed intake form submits to a receipt and a report hash', async ({ page }) => {
    await openFixture(page, 'intake-request');
    await page.locator('[data-binding="f_requester_email"] input').fill('amara@example.com');

    await expect(submitControl(page)).toBeEnabled();
    await submitControl(page).click();

    const receipt = page.locator('[data-receipt]');
    await expect(receipt).toBeVisible();
    await expect(page.locator('[data-receipt-verdict]')).toHaveAttribute(
      'data-receipt-verdict',
      'PASS',
    );
    await expect(page.locator('[data-report-origin]')).toHaveAttribute(
      'data-report-origin',
      'server',
    );
    await receiptHash(page);
  });

  test('a server failure offers the offline escape instead of a dead end', async ({ page }) => {
    // The one boundary this suite doubles: the fixture endpoint. A 500 is the failure the audit
    // found on three cards; the product must offer the bundled artifact rather than a wall.
    await page.route('**/api/fixtures/signup*', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'the record store is unavailable' }),
      }),
    );

    await page.goto('/?fixture=signup');
    const failed = page.locator('[data-served="failed"]');
    await expect(failed).toBeVisible();
    await expect(failed).toContainText(/could not be loaded/i);

    const escape = page.locator('[data-open-offline]');
    await expect(escape).toBeVisible();
    await escape.click();

    await expect(page.locator('.workspace')).toHaveAttribute('data-offline', 'true');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
  });

  test('a required photo can be attached and blocks while absent', async ({ page }) => {
    await openFixture(page, 'site-evidence');

    const cover = page.locator('[data-binding="f_cover_photo"]');
    await expect(cover).toBeVisible();

    // Remove the starting photo: the required field must block, in the product's own words.
    await cover.getByRole('button', { name: /Remove/ }).click();
    await expect(page.locator('[data-readiness]').first()).toHaveAttribute(
      'data-readiness',
      'BLOCKED',
    );
    await expect(cover).toContainText(/Cover photo is required/i);

    // Attach one through the host's own capture dialog.
    await cover.getByRole('button', { name: /Attach file/ }).click();
    const capture = page.locator('[data-capture-dialog="media"]');
    await expect(capture).toBeVisible();
    await capture.locator('input[type="file"]').setInputFiles({
      name: 'cover.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    });
    await capture.getByRole('button', { name: 'Use this photo', exact: true }).click();
    await expect(capture).toHaveCount(0);

    await expect(page.locator('[data-readiness]').first()).toHaveAttribute(
      'data-readiness',
      'SUBMIT',
    );
    await expect(cover).not.toContainText(/Cover photo is required/i);
  });

  test('the language switch changes the form labels and the chrome', async ({ page }) => {
    await openFixture(page, 'signup');
    const heading = page.getByRole('heading', { level: 2 }).first();
    const before = await heading.innerText();
    await expect(page.locator('[data-wizard-submit]')).toHaveText('Submit');

    await openSessionSettings(page);
    await page
      .locator('nav[aria-labelledby="locale-label"]')
      .getByRole('button', { name: 'es', exact: true })
      .click();

    // The form's own label moved…
    await expect(heading).not.toHaveText(before);
    await expect(heading).toHaveText('Antes de empezar');
    // …and so did the host chrome around it, including the action the thumb presses.
    await expect(page.locator('[data-wizard-submit]')).toHaveText('Enviar');
    await expect(page.locator('[data-save-draft]')).toHaveText('Guardar borrador');
  });
});
