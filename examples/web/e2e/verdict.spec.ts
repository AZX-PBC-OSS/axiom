import { expect, test } from '@playwright/test';
import { input, openFixture, readiness, report, submit, submitControl } from './journeys.js';

/**
 * **The readiness verdict, arm by arm, each stated by the same light.**
 *
 * `SUBMIT` is the only arm that offers the submit control, because it is the only arm where
 * this device found nothing blocking and nothing undecided. `BLOCKED` names decided reasons in
 * the summary above the form. A third state exists — `UNDETERMINED`, where a block check could
 * not be decided — and it is proved by the runtime's own suite (`redacted-required`, readiness);
 * no served signup record here can reach it, because its omitted contact values are named in
 * `redacted` and therefore read `DEFERRED`, which is a handoff rather than an open question
 * (`[ACCESS-3.1.2]`). The handoff arm the served path *does* produce is asserted below.
 *
 * Every arm is driven through the served record path, so the state is the one a deployment
 * renders rather than a fixture read directly.
 */
test.describe('the readiness verdict arms', () => {
  test('SUBMIT lights ready and offers the submit control', async ({ page }) => {
    await openFixture(page, 'signup');

    await expect(readiness(page)).toHaveAttribute('data-readiness', 'SUBMIT');
    await expect(page.locator('[data-status-chip]')).toHaveText('Ready');
    await expect(submitControl(page)).toBeEnabled();
    await expect(submitControl(page)).toHaveAttribute('data-submit-verdict', 'SUBMIT');

    await submit(page);
    const served = await report(page);
    expect(served['schemaId']).toBe('s_signup');
    expect(served['status']).toBe('PASS');
  });

  test('BLOCKED lights the refusal, names the blocker and withholds the submit control', async ({
    page,
  }) => {
    await openFixture(page, 'signup');
    await input(page, 'f_full_name').fill('');

    await expect(readiness(page)).toHaveAttribute('data-readiness', 'BLOCKED');
    await expect(page.locator('[data-status-chip]')).toHaveText('Blocked · 1 issue');
    await expect(page.locator('[data-error-summary]')).toContainText('Full name is required');
    await expect(submitControl(page)).toBeDisabled();
    await expect(submitControl(page)).toHaveAttribute('data-submit-verdict', 'BLOCKED');
  });

  test('a withheld requirement is a handoff the server settles, and the page still submits', async ({
    page,
  }) => {
    await openFixture(page, 'signup', 'withheld');

    // A value the server withholds is `DEFERRED`, not `UNKNOWN` (`[ACCESS-3.1.2]`): the value
    // exists on the server tier, so this device has nothing wrong and nothing open to report,
    // and the panel states the handoff in words rather than leaving a bare `Ready`.
    await expect(readiness(page)).toHaveAttribute('data-readiness', 'SUBMIT');
    await expect(readiness(page)).toHaveAttribute('data-undetermined-count', '0');
    await expect(readiness(page)).toHaveAttribute('data-blocker-count', '0');
    await expect(page.locator('[data-status-chip]')).toHaveText('Ready');
    await expect(page.locator('[data-deferred-checks]')).toContainText(
      'settled by the server when this record is submitted',
    );
    // Nothing the device could not decide is named, and nothing decided is wrong.
    await expect(page.locator('[data-undetermined-check]')).toHaveCount(0);
    await expect(readiness(page)).toHaveAttribute('data-missing-required', '');
    // A handoff is not a reason to withdraw the action: the SUBMIT arm offers its control, and
    // the server settles what the device could not.
    await expect(submitControl(page)).toBeEnabled();
  });
});
