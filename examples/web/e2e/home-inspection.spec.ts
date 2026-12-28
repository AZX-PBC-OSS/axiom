import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  control,
  goToLastStep,
  goToStep,
  input,
  openFixture,
  readout,
  report,
  sign,
  submit,
  submitControl,
} from './journeys.js';

/** How many records this process holds for one fixture and the session's principal. */
async function recordCount(page: Page, fixture: string): Promise<number> {
  const response = await page.request.get(`/api/records?fixture=${encodeURIComponent(fixture)}`);
  const body: unknown = await response.json();
  if (
    typeof body !== 'object' ||
    body === null ||
    !Array.isArray((body as { records?: unknown }).records)
  ) {
    throw new Error('the records endpoint did not answer a list');
  }
  return (body as { records: readonly unknown[] }).records.length;
}

/**
 * **home-inspection** — the measures row list, a per-row computed total, and the offline
 * `DEFERRED` check the server settles.
 *
 * The rows are the session's own identities: adding one, editing one and removing one are the
 * record's structural operations through the adapter. The report is decided by the server, where
 * the checks the device deferred are settled: a record its audit refuses is not stored, and a
 * repaired one is sealed with exactly the bytes the receipt paints.
 */
test.describe('home-inspection', () => {
  test('adds, edits and removes measures rows', async ({ page }) => {
    await openFixture(page, 'home-inspection');
    await goToStep(page, 'Safety checks');
    await goToStep(page, 'Measures');

    // Arriving at a step is announced and moves focus to its heading, so the next Tab starts
    // inside the page the reader just moved to. Both are page obligations, not the library's.
    await expect(page.getByRole('heading', { name: 'Measures' })).toBeFocused();
    await expect(page.locator('[data-step-status]')).toHaveText(/^Step \d+ of \d+: Measures$/);

    const rows = page.locator('[data-row]');
    await expect(rows).toHaveCount(2);

    await page.getByRole('button', { name: 'Add row' }).click();
    await expect(rows).toHaveCount(3);
    await expect(rows.last().locator('[data-binding="f_measure_label"] input')).toHaveValue(
      'row_1',
    );
    await page.getByRole('button', { name: 'Add row' }).click();
    await expect(rows).toHaveCount(4);
    const added = rows.last();
    await expect(added.locator('[data-binding="f_measure_label"] input')).toHaveValue('row_2');
    // The row's own identity, as the adapter committed it, addresses the removal. A key the
    // engine could have minted itself (`row_2`) is not echoed back as a control name — the row
    // list names it by its position instead — so the assertion pins the name the reader actually
    // hears while still proving the DOM row is the identity the adapter committed.
    const addedRowKey = await added.getAttribute('data-row');
    expect(addedRowKey).toBe('row_2');

    // A row's computed member is the artifact's item rule, not host arithmetic: the seeded
    // kitchen row reads 13.25 against a baseline of 10, then the row edit moves it to 14.
    await input(page, 'f_baseline').fill('10');
    const kitchen = rows.first();
    await expect(kitchen.locator('[data-readonly="f_measure_deviation"]')).toHaveText('3.25');
    await kitchen.locator('[data-binding="f_measure_value"] input').fill('14');
    await expect(kitchen.locator('[data-readonly="f_measure_deviation"]')).toHaveText('4');

    const remove = added.getByRole('button', { name: 'Remove row Readings 4' });
    await expect(remove).toBeVisible();
    await remove.click();
    await expect(rows).toHaveCount(3);
  });

  test('refuses what its own audit cannot accept, then seals the repaired record', async ({
    page,
  }) => {
    await openFixture(page, 'home-inspection');
    const before = await recordCount(page, 'home-inspection');
    await goToLastStep(page);
    await submit(page);

    // The device defers the audit and offers Submit; the server settles it and refuses. Nothing
    // is stored, and the page states the refusal in plain words without leaking machine codes.
    await expect(page.getByRole('alert')).toContainText(
      'The server refused the submission, so nothing was sent.',
    );
    await expect(page.getByRole('alert')).not.toContainText('not_submittable');
    await expect(page.locator('[data-receipt]')).toHaveCount(0);
    expect(await recordCount(page, 'home-inspection')).toBe(before);

    // Repair the audited value. The meter reading is 48210 and the baseline 12.5, above the
    // 1000× bound the server enforces; 50 makes the audit pass without touching a value the
    // signature covers.
    await goToStep(page, 'Measures');
    await input(page, 'f_baseline').fill('50');
    await input(page, 'f_baseline').blur();
    await goToLastStep(page);
    await sign(page);
    await submit(page);

    const sealed = await report(page);
    expect(sealed['status']).toBe('PASS');
    const rules = sealed['rules'] as { ruleId: string; status: string }[];
    expect(rules.find((rule) => rule.ruleId === 'r_server_audit')?.status).toBe('PASS');
    expect(rules.find((rule) => rule.ruleId === 'r_gate_closeout')?.status).toBe('PASS');

    // The receipt is the stored bytes: the server holds exactly one more record, and its report
    // is the body the receipt painted.
    expect(await recordCount(page, 'home-inspection')).toBe(before + 1);
    const list = await page.request.get('/api/records?fixture=home-inspection');
    const { records } = (await list.json()) as { records: { id: string }[] };
    const newest = records[0];
    if (newest === undefined) throw new Error('the server stored no record');
    const detail = await page.request.get(`/api/records/${encodeURIComponent(newest.id)}`);
    const stored = (await detail.json()) as { record: { report: string } };
    expect(JSON.parse(stored.record.report)).toEqual(sealed);
  });

  test('sign waits for the signer request and record write before resolving', async ({ page }) => {
    await openFixture(page, 'home-inspection');
    await goToStep(page, 'Measures');
    await input(page, 'f_baseline').fill('50');
    await input(page, 'f_baseline').blur();
    await goToLastStep(page);

    // The seed record already carries a signature, so the binding says Signed before the journey
    // presses Sign. Waiting on that text alone would return while the new capture is still in
    // flight, which is the race this test holds open.
    await expect(control(page, 'f_signature')).toContainText('Signed');

    let signal = (): void => {
      throw new Error('the route was not armed');
    };
    let release = (): void => {
      throw new Error('the route was not armed');
    };
    const signerHit = new Promise<void>((resolve) => {
      signal = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/fixtures/home-inspection/signature', async (route) => {
      signal();
      await gate;
      await route.continue();
    });

    let settled = false;
    const signing = sign(page).then(() => {
      settled = true;
    });
    try {
      await signerHit;

      const trigger = control(page, 'f_signature').getByRole('button', { name: /^Sign /u });
      await expect(trigger).toBeDisabled();
      await expect(trigger).toHaveAttribute('aria-busy', 'true');
      await expect(control(page, 'f_signature')).toContainText('Signed');

      // The signature is not committed until the signer request and the record write settle,
      // so Submit is disabled, busy, and described by the signature sentence rather than the
      // issue count while the route is held.
      const submitButton = submitControl(page);
      await expect(submitButton).toBeDisabled();
      await expect(submitButton).toHaveAttribute('aria-busy', 'true');
      await expect(submitButton).toHaveAttribute('aria-describedby', 'step-submit-reason');
      const reason = page.locator('#step-submit-reason');
      await expect(reason).toContainText('signature');
      await expect(reason).not.toContainText('issue');

      // The signer response is held, so a correct helper must still be waiting. Locator protocol
      // roundtrips flush any pending continuation before the promise state is read.
      for (let roundtrip = 0; roundtrip < 50; roundtrip += 1) {
        await page.locator('[data-render-tree]').getAttribute('data-render-tree');
      }
      expect(settled).toBe(false);
    } finally {
      release();
    }
    await signing;

    await expect(submitControl(page)).toBeEnabled();
    await expect(submitControl(page)).not.toHaveAttribute('aria-busy', 'true');
    await submit(page);
    const sealed = await report(page);
    expect(sealed['status']).toBe('PASS');
  });

  test('does not offer a write to a value a rule owns', async ({ page }) => {
    await openFixture(page, 'home-inspection');
    await goToStep(page, 'Safety checks');
    await goToStep(page, 'Measures');
    // A computed member is painted read-only: no input, so no keystroke can claim it.
    await expect(control(page, 'f_reading_delta').locator('input')).toHaveCount(0);
    await expect(readout(page, 'f_reading_delta')).toHaveCount(1);
  });
});

/**
 * **The checkpoint bar.**
 *
 * The compiled fixture's first page carries a required value and a numeric rule, its second page
 * is untouched, and a hidden page sits between the second and the last. Next is a real button
 * that refuses with visible text and moves focus to the page's own summary, the checkpoint bar
 * counts the reasons, and a forward move from a clean page lands with focus on the new heading.
 */
test.describe('the checkpoint bar', () => {
  test('refuses a dirty page, counts two problems, then completes it', async ({ page }) => {
    await page.goto('/?fixture=checkpoints');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    await expect(page.locator('[data-stepper-step][aria-current="step"]')).toHaveAttribute(
      'data-stepper-step',
      'step_intake',
    );

    const next = page.locator('[data-wizard-next]');
    // The control stays enabled: a click is a request, and the refusal is stated rather than
    // prevented in silence.
    await expect(next).toBeEnabled();
    await expect(page.locator('[data-checkpoint="step_hidden"]')).toHaveCount(0);

    await next.click();
    await expect(page.locator('#step-next-reason')).toBeVisible();
    await expect(page.locator('#step-next-reason')).toContainText('1 problem');
    await expect(page.locator('[data-error-summary]')).toBeFocused();

    // The reference is still unanswered: a bad numeric value adds the second reason, and the
    // checkpoint and the refusal both say two.
    await input(page, 'f_reading').fill('-5');
    await input(page, 'f_reading').blur();
    await next.click();
    await expect(page.locator('#step-next-reason')).toContainText('2 problems');
    await expect(page.locator('[data-stepper-step][data-step-state="current"]')).toHaveAttribute(
      'data-checkpoint-problems',
      '2',
    );

    // Answering the reference and fixing the reading leaves nothing, and the same control
    // advances the page.
    await input(page, 'f_site_ref').fill('SITE-1');
    await input(page, 'f_reading').fill('12');
    await input(page, 'f_reading').blur();
    await next.click();
    await expect(page.locator('[data-step="step_details"]')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Details' })).toBeFocused();
    await expect(page.locator('[data-stepper-step="step_intake"]')).toHaveAttribute(
      'data-step-state',
      'complete',
    );

    // Back keeps the values the session wrote; the page is the reader's, not a fresh render.
    await page.locator('[data-wizard-back]').click();
    await expect(page.locator('[data-step="step_intake"]')).toBeVisible();
    await expect(input(page, 'f_site_ref')).toHaveValue('SITE-1');
    await expect(input(page, 'f_reading')).toHaveValue('12');
  });

  test('skips the hidden page in both directions', async ({ page }) => {
    await page.goto('/?fixture=checkpoints');
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    await input(page, 'f_site_ref').fill('SITE-1');
    await input(page, 'f_reading').fill('12');
    await input(page, 'f_reading').blur();

    await page.locator('[data-wizard-next]').click();
    await expect(page.locator('[data-step="step_details"]')).toBeVisible();
    await page.locator('[data-wizard-next]').click();

    // Details' forward move skips the hidden page; it is not painted and has no checkpoint.
    await expect(page.locator('[data-step="step_final"]')).toBeVisible();
    await expect(page.locator('[data-step="step_hidden"]')).toHaveCount(0);
    await expect(page.locator('[data-checkpoint="step_hidden"]')).toHaveCount(0);

    await page.locator('[data-wizard-back]').click();
    await expect(page.locator('[data-step="step_details"]')).toBeVisible();
    await expect(page.locator('[data-step="step_hidden"]')).toHaveCount(0);
  });
});
