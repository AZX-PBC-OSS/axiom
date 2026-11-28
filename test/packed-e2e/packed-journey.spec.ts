import { expect, test } from '@playwright/test';
import {
  control,
  goToLastStep,
  goToStep,
  openFixture,
  sign,
  submit,
} from '../../examples/web/e2e/journeys.js';

/**
 * The published basics, one journey.
 *
 * This is the served lane's `home-inspection` journey driven against an application installed
 * from the seven packed tarballs: compile and evaluate (the record the page renders was decided
 * by the packed runtime), render, fill a value, see a `validate` rule refuse it, cross a branch,
 * add a row, submit and read the report. A missing file, an export that does not resolve or a
 * declaration that does not compile fails before this file runs; a rendering or evaluation
 * defect fails here.
 *
 * The moves come from `examples/web/e2e/journeys.ts` rather than a second copy here. They
 * describe how this application is driven (its stepper is the host's chrome, so a step is reached
 * by pressing Next until the named checkpoint is current), and a copy in this file went stale
 * once already: it clicked a `nav[aria-label="Steps"]` the application no longer paints, and the
 * lane waited for a control nobody renders.
 */

test.describe('the packed consumer', () => {
  test('compiles, evaluates, renders, validates, branches, adds a row, submits and reports', async ({
    page,
  }) => {
    await openFixture(page, 'home-inspection');

    // A wizard step is the artifact's own layout, painted by the generic renderer.
    await goToStep(page, 'Safety checks');

    // A `enabled` rule is a branch: the safety-switch test is fillable until the waiver is
    // claimed, and not afterwards.
    const switchTest = control(page, 'f_test_rcbo').locator('input');
    await expect(switchTest).toBeEnabled();
    await control(page, 'f_waiver').locator('input').check();
    await expect(switchTest).toBeDisabled();
    await control(page, 'f_waiver').locator('input').uncheck();

    // A `validate` rule refuses a value as it is typed, in the message the artifact declares.
    await control(page, 'f_test_smoke').locator('input').uncheck();
    await expect(control(page, 'f_test_smoke')).toContainText('The smoke alarm test did not pass.');
    await control(page, 'f_test_smoke').locator('input').check();
    await expect(control(page, 'f_test_smoke')).not.toContainText(
      'The smoke alarm test did not pass.',
    );

    await goToStep(page, 'Measures');
    // The seeded record states a baseline its own server audit refuses; 50 is under the bound
    // the audit enforces, so the record the journey submits is one the server will seal.
    await control(page, 'f_baseline').locator('input').fill('50');

    // A row is the record's own structure: adding one is a session operation, not a re-render.
    const rows = page.locator('[data-row]');
    const before = await rows.count();
    await page.getByRole('button', { name: 'Add row' }).click();
    await expect(rows).toHaveCount(before + 1);

    // Submit is the last page's action: every earlier page offers Next in its place. The record
    // carries a signature the signer must give before the server will accept it.
    await goToLastStep(page);
    await sign(page);
    await submit(page);
    const text = await page.getByTestId('report').textContent();
    const report = JSON.parse(text ?? '{}') as {
      readonly schemaId?: string;
      readonly reportHash?: string;
    };
    expect(report.schemaId).toBe('s_home_inspection');
    expect(report.reportHash).toMatch(/^[0-9a-f]{64}$/);
  });
});
