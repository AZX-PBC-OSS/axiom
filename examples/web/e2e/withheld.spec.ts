import { expect, test } from '@playwright/test';
import { actAs, control, openFixture, readiness, submit, submitControl } from './journeys.js';

/**
 * **A value the server withholds is a handoff, not absent and not empty.**
 *
 * The projection never carries a withheld value (`[ACCESS-7.1.1]`), and the page is told which
 * field was withheld instead of being handed a blank it cannot distinguish from the user's own
 * unanswered box. The `withheld` principal is the server's answer for that state: contact details
 * are withheld on read and the overlay states them `read_only`, so the control is painted and the
 * deferral is stated beside it.
 *
 * A required field in that state is a **handoff**, not an open question: `[ACCESS-3.1.2]` reads a
 * server-omitted value as `DEFERRED` because the value exists and belongs to a server-tier
 * evaluation, so readiness stays clean, `hasDeferredChecks` is set, and the verdict is `SUBMIT`
 * with the server settling the check. It is never `missing` (the device does not accuse the
 * respondent of a value the server chose not to send), and it never turns the form into a
 * read-only page the reader cannot submit.
 */
test.describe('a served record with a withheld value', () => {
  test('states the handoff, submits, and names what the server settled on the receipt', async ({
    page,
  }) => {
    // The server's answer is the fact the page renders: the value is absent from `values`, and
    // the projection names the handoff as a server-held value rather than an overlay state.
    await actAs(page, 'withheld');
    const response = await page.request.get('/api/fixtures/signup');
    expect(response.status()).toBe(200);
    const body = (await response.json()) as {
      values: Record<string, unknown>;
      redacted: { fieldId: string }[];
      withheld: { fieldId: string; reason: string }[];
    };
    expect(Object.keys(body.values)).not.toContain('f_email');
    expect(Object.keys(body.values)).not.toContain('f_phone');
    expect(body.redacted.map((entry) => entry.fieldId).sort()).toEqual(['f_email', 'f_phone']);
    // The overlay itself withholds nothing: the server holds these values, which is the
    // distinction the two lists carry.
    expect(body.withheld).toEqual([]);

    await openFixture(page, 'signup', 'withheld');

    // Neither absent nor empty: the control exists, states the deferral, holds no editable box
    // (the overlay grants no write it would keep), and carries no required mark.
    const email = control(page, 'f_email');
    await expect(email).toHaveAttribute('data-deferred', 'f_email');
    await expect(email).not.toHaveAttribute('data-required', '');
    await expect(email.locator('[data-deferred-note]')).toContainText(
      'The server did not send this value.',
    );
    await expect(email.locator('input')).not.toBeEditable();
    await expect(email.locator('input')).toHaveValue('');
    await expect(email.locator('[data-deferred-note]')).toBeVisible();

    // The withheld phone is deferred too, even though it is not required.
    await expect(control(page, 'f_phone')).toHaveAttribute('data-deferred', 'f_phone');

    // The required withheld value is the server's to settle: the device decides nothing is wrong
    // and nothing is open, states the handoff in words, and never reports the value as missing.
    const status = readiness(page);
    await expect(status).toHaveAttribute('data-readiness', 'SUBMIT');
    await expect(status).toHaveAttribute('data-blocker-count', '0');
    await expect(status).toHaveAttribute('data-undetermined-count', '0');
    await expect(status).toHaveAttribute('data-missing-required', '');
    await expect(status.locator('[data-undetermined-check]')).toHaveCount(0);
    await expect(page.locator('[data-deferred-checks]')).toHaveText(
      'Some checks are settled by the server when this record is submitted.',
    );

    // Submission stays offered: a handoff is the server's work, not a reason to withhold the
    // action the reader came to take.
    await expect(submitControl(page)).toBeEnabled();
    await submit(page);

    const receipt = page.locator('[data-receipt]');
    await expect(receipt).toBeVisible();
    await expect(page.locator('[data-receipt-confirmation]')).toContainText(
      'The server settled the values and the checks it holds',
    );
  });
});
