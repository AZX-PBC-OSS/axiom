import { expect, test } from '@playwright/test';
import {
  actAs,
  control,
  enterFixture,
  input,
  openFixture,
  openSettings,
  captureSignature,
  readiness,
  report,
  sign,
  submit,
  submitControl,
} from './journeys.js';

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The values a submission posted, read without trusting the shape the page sent. */
function postedValues(raw: string | null): Readonly<Record<string, unknown>> {
  const parsed: unknown = JSON.parse(raw ?? '{}');
  if (!isRecord(parsed) || !isRecord(parsed['values'])) {
    throw new Error('the submission body carries no values object');
  }
  return parsed['values'];
}

/**
 * **request-info** — a conditional branch excluded from the presentation, a locale switch, and
 * the agent hand-off over HTTP.
 *
 * The pet branch is `onHide: "exclude"`, so with the branch off the page shows no pet value at
 * all. The signer is the server: it signs the record it holds, so hiding the branch cannot
 * shrink what the signature covers. The submission is therefore refused while the covered branch
 * is excluded, and leaves once the branch is shown again — a client cannot sign less than the
 * record it submits.
 */
test.describe('request-info', () => {
  test('does not let a hidden branch shrink the signature the host captures', async ({ page }) => {
    await openFixture(page, 'request-info');

    // The branch is on in the record, so its fields are painted.
    await expect(control(page, 'f_pet_name')).toBeVisible();
    await expect(control(page, 'f_pet_document')).toBeVisible();

    // Turning it off removes both controls from the record's presentation.
    await control(page, 'f_has_pet').locator('input').uncheck();
    await expect(control(page, 'f_pet_name')).toHaveCount(0);
    await expect(control(page, 'f_pet_document')).toHaveCount(0);

    // The signature this record carries binds `f_pet_name`. The host checks the same coverage
    // the server will check, so the page is blocked before Submit is offered.
    await expect(readiness(page)).toHaveAttribute('data-readiness', 'BLOCKED');
    await expect(page.locator('[data-coverage-blocked]')).toContainText('signature covers');
    await expect(page.locator('[data-coverage-blocked]')).toContainText('Pet name');
    await expect(submitControl(page)).toBeDisabled();

    // The host signs the record the server holds. The branch the page hid is still covered, so
    // the capture cannot be used to submit a record that omits it: a client may not shrink the
    // covered set by hiding a field.
    await sign(page);
    await expect(submitControl(page)).toBeDisabled();

    // Show the branch again: the value the signature binds is in the record, and the
    // submission leaves with it.
    await control(page, 'f_has_pet').locator('input').check();
    const sent = page.waitForRequest((request) => request.url().includes('/submissions'));
    await submit(page);
    const values = postedValues((await sent).postData());
    expect(values).toHaveProperty('f_pet_name', 'Tibbles');
    const accepted = await report(page);
    expect(accepted['schemaId']).toBe('s_request_info');
  });

  test('does not adopt a signature when the record changes while signing', async ({ page }) => {
    await openFixture(page, 'request-info');
    let signal = (): void => {
      throw new Error('the route was not armed');
    };
    let release = (): void => {
      throw new Error('the route was not armed');
    };
    const signing = new Promise<void>((resolve) => {
      signal = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/fixtures/request-info/signature', async (route) => {
      signal();
      await gate;
      await route.continue();
    });
    const answered = page.waitForResponse((response) => response.url().includes('/signature'));
    // The panel closes when the image is stored; the signer call that follows is the gated one,
    // so the edit below lands between the two and the host must refuse the stale answer.
    await captureSignature(page);
    await signing;
    // The rating is a real radio group now; choose the fourth star in its own field.
    await control(page, 'f_visit_rating').locator('input[type="radio"][value="4"]').check();
    release();
    await answered;

    // The capture is refused because the record moved while it was signer-side: the page keeps
    // the signature the record already held (the seed's 12 September 10:00), not the new one.
    await expect(page.getByRole('alert')).toContainText('changed while');
    await expect(control(page, 'f_signature')).toContainText('12/09/2026');
    await expect(control(page, 'f_signature')).toContainText('2 fields covered');
  });

  test('switches locale without recompiling the artifact', async ({ page }) => {
    await openFixture(page, 'request-info');
    await openSettings(page);
    await page
      .getByRole('navigation', { name: 'Language' })
      .getByRole('button', { name: 'fr' })
      .click();
    await expect(page.getByRole('heading', { name: 'Votre avis' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Votre animal' })).toBeVisible();
  });

  test('an agent fills a field over HTTP and the browser renders it', async ({ page }) => {
    // The fill is a capability and lands on the caller's record, so the page opens as the agent
    // and reads its own record back.
    await actAs(page, 'agent');
    await openFixture(page, 'request-info', 'agent');

    const filled = await page.request.post('/api/fixtures/request-info/agent', {
      data: { fieldId: 'f_response_ref', value: 'resp-agent-1' },
    });
    expect(filled.status()).toBe(200);
    const body = (await filled.json()) as {
      filled: string;
      fields: { fieldId: string; value?: unknown }[];
    };
    expect(body.filled).toBe('f_response_ref');
    // A value the agent may not read never appears in what it is sent.
    expect(body.fields.find((field) => field.fieldId === 'f_reviewer_note')?.value).toBeUndefined();

    // The server owns the change; the browser's next read of the record carries it.
    await page.reload();
    await enterFixture(page, 'request-info');
    await expect(input(page, 'f_response_ref')).toHaveValue('resp-agent-1');
  });
});
