import { expect, test } from '@playwright/test';
import { control, openFixture, readiness, submit, submitControl } from './journeys.js';

/**
 * **A record the backend partly holds, stated as handoffs rather than gaps.**
 *
 * The `access-handover` fixture is served to two principals. Both receive the same record: a
 * client name the server holds and redacts, a case reference the overlay masks, a triage note it
 * stores write-only, a staff section the `staff_notes` capability opens, and a summary the person
 * handing the case on must write.
 *
 * The page states every value it did not receive (`ACCESS-3.1.2`) and never notes a required mark
 * on a control the reader cannot act on. The one empty requirement it *can* settle blocks with its
 * own sentence, so a reviewer sees the difference between a handoff and a gap. Submission stays
 * offered, and the receipt names what the server settled without a rule id, a field id or a verdict
 * token.
 */

interface Projection {
  readonly values: Readonly<Record<string, unknown>>;
  readonly redacted: readonly { readonly fieldId: string }[];
  readonly withheld: readonly { readonly fieldId: string; readonly reason: string }[];
}

test.describe('a case handover the referrer is served', () => {
  test('states each handoff, marks only the gap, and submits with the server settling the rest', async ({
    page,
  }) => {
    await openFixture(page, 'access-handover', 'referrer');

    // The projection: the withheld values are absent, and the two lists say why each one is.
    const served = await page.request.get('/api/fixtures/access-handover');
    expect(served.status()).toBe(200);
    const projection = (await served.json()) as Projection;
    expect(projection.values).toEqual({});
    expect(projection.redacted.map((entry) => entry.fieldId)).toEqual(['f_client_name']);
    expect(projection.withheld).toEqual([
      { fieldId: 'f_case_ref', reason: 'masked' },
      { fieldId: 'f_triage_note', reason: 'write_only' },
    ]);

    // A redacted required value is the server's handoff: the sentence is stated, and neither a
    // required mark nor an editable box invites the reader to answer what it cannot.
    const clientName = control(page, 'f_client_name');
    await expect(clientName).toHaveAttribute('data-deferred', 'f_client_name');
    await expect(clientName).not.toHaveAttribute('data-required', '');
    await expect(clientName.locator('[data-deferred-note]')).toContainText(
      'The server did not send this value.',
    );
    await expect(clientName.locator('input')).not.toBeEditable();
    await expect(clientName.locator('input')).toHaveAttribute('aria-required', 'false');

    // A masked required value: the host stand-in is the only text, and it is not an input.
    const caseRef = control(page, 'f_case_ref');
    await expect(caseRef).toHaveAttribute('data-deferred', 'f_case_ref');
    await expect(caseRef).not.toHaveAttribute('data-required', '');
    await expect(caseRef.locator('output')).toContainText('••••');
    await expect(caseRef.locator('input')).toHaveCount(0);
    await expect(caseRef.locator('[data-deferred-note]')).toContainText(
      'The server did not send this value.',
    );

    // A stored write-only value: the same sentence and no mark, but the access answer permits a
    // replacement, so the reader gets an empty textarea and never sees the stored text.
    const triage = control(page, 'f_triage_note');
    await expect(triage).toHaveAttribute('data-deferred', 'f_triage_note');
    await expect(triage).not.toHaveAttribute('data-required', '');
    const triageNote = triage.locator('textarea');
    await expect(triageNote).toBeEditable();
    await expect(triageNote).toHaveAttribute('aria-required', 'false');
    await expect(triageNote).toHaveValue('');
    await expect(triage.locator('[data-deferred-note]')).toContainText(
      'The server did not send this value.',
    );
    await expect(triage).not.toContainText('Referred by the regional office.');

    // The staff section is gated by a capability this principal does not hold: no heading, no
    // control, and no sentence naming a field it never received.
    await expect(control(page, 'f_staff_ref')).toHaveCount(0);
    await expect(control(page, 'f_staff_notes')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Staff review' })).toHaveCount(0);

    // The one requirement the page can settle is the one that blocks, with its declared sentence:
    // the contrast a reviewer needs between a handoff and a gap.
    const summary = control(page, 'f_summary');
    await expect(summary).toHaveAttribute('data-required', '');
    await expect(summary.locator('textarea')).toBeEditable();
    await expect(summary.locator('textarea')).toHaveAttribute('aria-required', 'true');
    await expect(readiness(page)).toHaveAttribute('data-readiness', 'BLOCKED');
    await expect(page.locator('[data-error-summary]')).toContainText(
      'Describe what the client needs.',
    );

    // The server-tier check is a handoff the device states, not a failure.
    await expect(page.locator('[data-deferred-checks]')).toContainText(
      'settled by the server when this record is submitted',
    );

    await summary.locator('textarea').fill('The client needs a ramp to the front door.');
    await expect(readiness(page)).toHaveAttribute('data-readiness', 'SUBMIT');
    await expect(submitControl(page)).toBeEnabled();

    await submit(page);
    const receipt = page.locator('[data-receipt]');
    await expect(receipt).toBeVisible();
    await expect(receipt.locator('[data-receipt-outcome]')).toHaveAttribute(
      'data-receipt-outcome',
      'accepted',
    );
    const confirmation = await receipt.locator('[data-receipt-confirmation]').innerText();
    // The server settled what the device could not; the confirmation says so in the host's own
    // words, with no rule id, field id or verdict token.
    expect(confirmation).toContain('The server settled the values and the checks it holds');
    expect(confirmation).not.toMatch(/\b(?:PASS|FAIL|DEFERRED|UNKNOWN)\b/u);
    expect(confirmation).not.toMatch(/\b[fs]_[A-Za-z0-9_]+/u);
  });

  test('leaves a skipped check out of the validation panel instead of painting it green', async ({
    page,
  }) => {
    await openFixture(page, 'access-handover', 'referrer');
    await page.getByRole('tab', { name: 'Validation' }).click();

    const panel = page.locator('[data-validation-view]');
    await expect(panel).toBeVisible();
    // `r_case_ref_format` reads the masked reference, so the access answer skipped it: it is
    // neither a pass nor a failure and the panel names neither.
    await expect(panel.locator('[data-check-summary]')).toContainText('4 checks pass, 0 fail');
    await expect(panel.locator('[data-check-summary]')).toContainText('1 not answered');
    await expect(panel).not.toContainText('r_case_ref_format');
    // The server-tier check is the one result still awaiting an answer, and the panel names it.
    await expect(panel.locator('[data-failing-rules]')).toContainText('r_eligibility');
  });

  test('the supervisor sees the capability-gated section and the same handoffs', async ({
    page,
  }) => {
    await openFixture(page, 'access-handover', 'supervisor');

    await expect(page.getByRole('heading', { name: 'Staff review' })).toBeVisible();
    await expect(control(page, 'f_staff_ref').locator('input')).toHaveValue('STAFF-7');
    await expect(control(page, 'f_staff_notes').locator('textarea')).toHaveValue(
      'Prior visit recorded.',
    );

    // The handoffs are the same record, so they read the same way.
    await expect(control(page, 'f_client_name')).toHaveAttribute('data-deferred', 'f_client_name');
    await expect(control(page, 'f_case_ref')).toHaveAttribute('data-deferred', 'f_case_ref');
    await expect(control(page, 'f_triage_note')).toHaveAttribute('data-deferred', 'f_triage_note');
    // The stored note is still a blind write the supervisor may replace.
    await expect(control(page, 'f_triage_note').locator('textarea')).toBeEditable();
    await expect(control(page, 'f_triage_note').locator('textarea')).toHaveValue('');
  });
});
