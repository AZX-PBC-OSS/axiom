import { expect, test } from '@playwright/test';
import {
  goToLastStep,
  input,
  openFixture,
  openSettings,
  readiness,
  report,
  sign,
  submitControl,
} from './journeys.js';

/**
 * **The wizard's forward action.**
 *
 * The footer is the only navigation: Next on a page that is complete, and Submit on the last
 * page. The cursor is the host's object (the same one the checkpoint bar reads), so a language
 * switch or a re-render never strands the reader between two copies of the same fact.
 */
test.describe('the wizard footer', () => {
  test('walks to the last page and submits there', async ({ page }) => {
    await openFixture(page, 'home-inspection');
    await expect(readiness(page)).toHaveAttribute('data-readiness', 'SUBMIT');

    // Four pages: three Next presses reach the last, which offers Submit instead of Next. The
    // server audit is repaired on the Measures page on the way; without that the server refuses
    // the record after the device has offered Submit.
    for (let press = 0; press < 2; press += 1) {
      const next = page.locator('[data-wizard-next]');
      await expect(next).toBeEnabled();
      await next.click();
    }
    await input(page, 'f_baseline').fill('50');
    await input(page, 'f_baseline').blur();
    const lastNext = page.locator('[data-wizard-next]');
    await expect(lastNext).toBeEnabled();
    await lastNext.click();
    await expect(page.locator('[data-step="step_evidence"]')).toBeVisible();
    await expect(page.locator('[data-wizard-next]')).toHaveCount(0);
    const submit = page.locator('[data-wizard-submit]');
    await expect(submit).toHaveText('Submit');
    await expect(submit).toBeEnabled();

    // Signing opens the host's capture panel. The panel is modal, so the journey signs through
    // it and dismisses it before it reaches the footer: leaving it open is a click the footer
    // never receives.
    await sign(page);
    await submit.click();
    const sealed = await report(page);
    expect(sealed['schemaId']).toBe('s_home_inspection');
    await expect(page.locator('[data-receipt]')).toBeVisible();
    await expect(page.locator('[data-wizard-submit]')).toHaveText('Submitted');
  });

  test('states why the last page cannot submit when the record is blocked', async ({ page }) => {
    await openFixture(page, 'home-inspection');
    // Reach the last page while the record is clean; a later page's forward jump is not offered,
    // so a blocked earlier page cannot be used to reach this one.
    await goToLastStep(page);
    // The meter reading is a numeric rule on this page: an impossible reading blocks the record.
    await input(page, 'f_meter_reading').fill('-1');
    await input(page, 'f_meter_reading').blur();
    await expect(readiness(page)).toHaveAttribute('data-readiness', 'BLOCKED');

    const submit = page.locator('[data-wizard-submit]');
    await expect(submit).toBeDisabled();
    await expect(page.locator('#step-submit-reason')).toContainText('issue');
    await expect(page.locator('[data-status-chip]')).toContainText('Blocked');
  });

  test('keeps the page across a language switch', async ({ page }) => {
    // site-visit is the multi-page fixture that carries a second locale.
    await openFixture(page, 'site-visit');
    await page.locator('[data-wizard-next]').click();
    await expect(page.locator('[data-step="step_measures"]')).toBeVisible();

    await openSettings(page);
    await page
      .getByRole('navigation', { name: 'Language' })
      .getByRole('button', { name: 'es', exact: true })
      .click();

    // The cursor lives in the host, not in the renderer's remounted subtree.
    await expect(page.locator('[data-step="step_measures"]')).toBeVisible();
    await expect(page.locator('[data-stepper-step][aria-current="step"]')).toHaveAttribute(
      'data-stepper-step',
      'step_measures',
    );
  });

  test('a handoff record keeps the footer action instead of withdrawing it', async ({ page }) => {
    await openFixture(page, 'signup', 'withheld');
    // The withheld values are the server's handoff, so a non-wizard form still offers Submit:
    // a required value the device did not receive is not a reason to lock the page.
    await expect(submitControl(page)).toBeEnabled();
  });
});
