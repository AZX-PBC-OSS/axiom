import { expect, test } from '@playwright/test';
import { WEB_ORIGIN } from '../support/origins.js';
import { axeViolations } from '../support/axe.js';
import { FILLER_STEP_BUDGET, createJourney, expectWithinBudget } from '../support/journey.js';
import {
  binding,
  draftNotice,
  errorSummary,
  expectAnnouncedIssueCount,
  expectNoHorizontalOverflow,
  fieldControl,
  fieldLabel,
  openFixture,
  openStep,
  receipt,
  signByKeyboard,
  signWithTypedName,
  statusChip,
  submitControl,
  switchLocale,
  tabToSelector,
  tabToText,
} from '../support/web.js';

/**
 * **The filler.**
 *
 * A person with a phone and one form to finish. Every case is a goal in their words, and every
 * assertion is something they would notice: a red mark before they typed, a summary that does
 * not take them to the field, a message that says "invalid" and stops, a hidden section that
 * forgets their answer, a row that jumps, a file refused in a language only an engineer reads, a
 * reload that loses the draft, a receipt that is a digest instead of a sentence.
 *
 * The forms are the served corpus, not a synthetic stub. The request form carries the conditional pet
 * branch; the assessment form carries real repeating rows and the offline draft; the evidence
 * form is the only served form with a media capture; sign-up is the one served document that
 * declares Arabic. Where the product has no surface for a requirement, the case fails on that
 * surface and the finding is written down rather than routed around.
 */
test.use({
  baseURL: WEB_ORIGIN,
  viewport: { width: 390, height: 844 },
  hasTouch: true,
});

test.describe('a person filling a form on their phone', () => {
  test('nothing is marked wrong before I touch the form', async ({ page }) => {
    await openFixture(page, 'request-info');

    // The first paint is not an accusation: one verdict, no summary, no control marked invalid.
    await expect(statusChip(page)).toHaveText('Ready');
    await expect(errorSummary(page)).toHaveCount(0);
    await expect(page.locator('[aria-invalid="true"]')).toHaveCount(0);

    // Merely visiting a control and leaving it is not a mistake.
    const reference = fieldControl(page, 'f_response_ref');
    await reference.focus();
    await reference.blur();
    await expect(errorSummary(page)).toHaveCount(0);
    await expect(page.locator('[aria-invalid="true"]')).toHaveCount(0);

    // The first deliberate answer, valid, is not an accusation either.
    await reference.fill('RESP-100');
    await reference.blur();
    await expect(errorSummary(page)).toHaveCount(0);
    await expect(statusChip(page)).toHaveText('Ready');
  });

  test('the form shows me every problem without sending, and takes me to the field', async ({
    page,
  }) => {
    await openFixture(page, 'request-info');
    const submissions: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/submissions')) submissions.push(request.url());
    });

    // Make one mistake: empty the one required text. The product paints its summary at once.
    const reference = fieldControl(page, 'f_response_ref');
    await reference.fill('');
    await reference.blur();

    const summary = errorSummary(page);
    await expect(summary).toBeVisible();
    await expect(summary).toContainText(/required/i);

    // The count is announced by the live verdict, not just painted somewhere off to the side.
    await expectAnnouncedIssueCount(page, 1);

    // Send is deliberately not offered while the record is blocked: a submission the engine
    // would refuse is not offered. The person asks for the problems instead, through the chip.
    const submit = submitControl(page);
    await expect(
      submit,
      'Send is deliberately disabled while a mistake stands; the form must not offer a submission it would refuse',
    ).toBeDisabled();
    await statusChip(page).click();
    const links = summary.locator('a');
    await expect(links.first()).toBeFocused();

    // Following the reason lands on the control that must change. This is the "show me where"
    // path the blocked form offers instead of a submit that refuses.
    await expect(links.first()).toHaveAttribute('href', /^#/);
    await links.first().click();
    await expect(reference).toBeFocused();

    // No submission was sent, and no receipt was painted: asking for the problems is not a send.
    expect(submissions, 'the blocked form posted a submission').toEqual([]);
    await expect(receipt(page)).toHaveCount(0);
    await expect(page.locator('[data-submit-status]')).toHaveText('');
  });

  test('each message tells me what to do next', async ({ page }) => {
    // The format messages are the ones a person cannot act on without already knowing the rule.
    await openFixture(page, 'signup');
    for (const [fieldId, typed] of [
      ['f_email', 'nope'],
      ['f_visits', '9999'],
    ] as const) {
      const control = fieldControl(page, fieldId);
      await control.fill(typed);
      await control.blur();
    }

    const summary = errorSummary(page);
    await expect(summary).toBeVisible();

    const email = summary.getByText(/email address/i).first();
    await expect(email).toBeVisible();
    await expect
      .soft(
        email,
        'the email message says the value is not an address but never says what an address looks like (no example, no @)',
      )
      .toContainText(/@|example|like|enter|type|use/i);

    const visits = summary.getByText(/between 1 and 12 visits/i).first();
    await expect(visits).toBeVisible();
    await expect
      .soft(
        visits,
        'the visits message says the value is outside a range but never names the range',
      )
      .toContainText(/between|at most|at least|\d+\s*(?:to|–|-)\s*\d+/i);

    // A message that does give the bound is the counter-example: it tells the person the one
    // number they need without a manual.
    await openFixture(page, 'site-visit');
    await openStep(page, 'Rooms and measures');
    const quantity = page
      .locator('[data-records="f_measures"] [data-row]')
      .first()
      .locator('[data-binding="f_quantity"] input');
    await quantity.fill('0');
    await quantity.blur();
    await expect(errorSummary(page)).toContainText(/at least 1/i);
  });

  test('a section can come and go without losing what I typed', async ({ page }) => {
    await openFixture(page, 'request-info');

    // The pet branch is on in the seeded record; write a new name into it.
    const petName = fieldControl(page, 'f_pet_name');
    await expect(petName).toBeVisible();
    await petName.fill('Mittens');
    await petName.blur();

    const petSwitch = fieldControl(page, 'f_has_pet');
    await petSwitch.uncheck();
    await expect(binding(page, 'f_pet_name')).toHaveCount(0);
    await expect(binding(page, 'f_pet_document')).toHaveCount(0);

    await petSwitch.check();
    await expect(fieldControl(page, 'f_pet_name')).toHaveValue('Mittens');
  });

  test('adding and removing rows keeps my other answers and my place', async ({ page }) => {
    await openFixture(page, 'site-visit');
    await openStep(page, 'Rooms and measures');

    const rows = page.locator('[data-records="f_measures"] [data-row]');
    await expect(rows).toHaveCount(3);

    // Edit the last row, then add a row: the three old values are untouched, and focus lands in
    // the row the add produced rather than on the body.
    const garage = page.locator('[data-row="garage-heat-pump"]');
    await garage.locator('[data-binding="f_room_name"] input').fill('Cellar');
    await garage.locator('[data-binding="f_room_name"] input').blur();
    await page.getByRole('button', { name: 'Add row', exact: true }).click();
    await expect(rows).toHaveCount(4);
    await expect(
      page.locator('[data-row="attic-insulation"] [data-binding="f_room_name"] input'),
    ).toHaveValue('Attic');
    await expect(
      page.locator('[data-row="attic-air-sealing"] [data-binding="f_room_name"] input'),
    ).toHaveValue('Attic');
    await expect(
      page.locator('[data-row="garage-heat-pump"] [data-binding="f_room_name"] input'),
    ).toHaveValue('Cellar');
    const focusAfterAdd = await page.evaluate(
      () => document.activeElement?.closest('[data-row]')?.getAttribute('data-row') ?? null,
    );
    expect(focusAfterAdd, 'focus left the rows after Add row').not.toBeNull();
    expect(focusAfterAdd, 'focus did not land in the row the add produced').not.toBe(
      'garage-heat-pump',
    );

    // Edit the last real row again, then delete a different row. The other answers survive.
    const edited = page.locator('[data-row="garage-heat-pump"]');
    await edited.locator('[data-binding="f_room_name"] input').focus();
    await page
      .locator('[data-row="attic-insulation"]')
      .getByRole('button', { name: /Remove row/ })
      .click();
    await expect(rows).toHaveCount(3);
    await expect(
      page.locator('[data-row="garage-heat-pump"] [data-binding="f_room_name"] input'),
    ).toHaveValue('Cellar');

    // The person was editing the garage row; a delete elsewhere should leave them there. The
    // product moves focus to the next row's Remove button instead.
    const focusAfterRemove = await page.evaluate(
      () => document.activeElement?.closest('[data-row]')?.getAttribute('data-row') ?? null,
    );
    expect
      .soft(focusAfterRemove, 'after deleting a different row, focus left the row being edited')
      .toBe('garage-heat-pump');
  });

  test('a file that is too big is refused in words I can act on', async ({ page }) => {
    await openFixture(page, 'site-evidence');
    const cover = binding(page, 'f_cover_photo');
    await expect(cover).toBeVisible();

    // The capture is a dialog: choose the file, see its size, then ask the host to use it.
    await cover.getByRole('button', { name: /Attach file/ }).click();
    const capture = page.locator('[data-capture-dialog="media"]');
    await expect(capture).toBeVisible();
    await capture.locator('input[type="file"]').setInputFiles({
      name: 'huge-photo.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.alloc(6 * 1024 * 1024, 1),
    });
    await expect(capture).toContainText(/huge-photo\.jpg/i);

    await capture.getByRole('button', { name: 'Use this photo', exact: true }).click();
    const refusal = capture.getByRole('alert');
    await expect(refusal).toBeVisible();
    await expect
      .soft(refusal, 'the refusal does not name the file the person chose')
      .toContainText(/huge-photo\.jpg/i);
    await expect
      .soft(refusal, 'the refusal does not name the size limit the person hit')
      .toContainText(/5\s*MB|five megabytes|5,000,000|5000000/i);

    // The refusal is a place to act, not a wall: the offered action is still there, and Cancel
    // returns to a form that still works.
    await expect(
      capture.getByRole('button', { name: 'Use this photo', exact: true }),
    ).toBeEnabled();
    await capture.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(capture).toHaveCount(0);

    // The seeded cover is intact, the picker is offered, and another answer can still be typed.
    await expect(cover).toContainText(/Cover photo is required|2 KB|JPEG/i);
    await expect(cover.getByRole('button', { name: /Attach file/ })).toBeEnabled();
    const siteReference = fieldControl(page, 'f_site_ref');
    await siteReference.fill('SITE-REFUSAL-CHECK');
    await expect(siteReference).toHaveValue('SITE-REFUSAL-CHECK');
  });

  test('reloading the page brings my draft back and says so', async ({ page }) => {
    await openFixture(page, 'site-visit');
    const reference = fieldControl(page, 'f_assessment_ref');
    await reference.fill('REF-DRAFT-42');
    await reference.blur();
    await expect(draftNotice(page)).toHaveAttribute('data-draft', 'saved');

    await page.reload();
    await expect(page.locator('[data-render-tree]')).toBeVisible();
    await expect(draftNotice(page)).toHaveAttribute('data-draft', 'restored');
    await expect(draftNotice(page)).toContainText(/reopened the draft/i);
    await expect(fieldControl(page, 'f_assessment_ref')).toHaveValue('REF-DRAFT-42');
  });

  test('I can finish with the keyboard alone, on a phone', async ({ page }) => {
    await openFixture(page, 'request-info');
    await expectNoHorizontalOverflow(page);

    // No click, no fill, no programmatic focus: Tab, type, Enter.
    await tabToSelector(page, '[data-binding="f_response_ref"] input');
    await page.keyboard.press('End');
    await page.keyboard.type('KEYBOARD');

    // Sign, because the server only accepts a capture this process issued. Enter opens the
    // host's capture dialog; the dialog itself is completed by keyboard from its first radio.
    await tabToText(page, 'Sign');
    await page.keyboard.press('Enter');
    await signByKeyboard(page);

    await tabToText(page, 'Submit');
    await page.keyboard.press('Enter');

    await expect(receipt(page)).toBeVisible();
    await expect(page.locator('[data-receipt-outcome]')).toHaveAttribute(
      'data-receipt-outcome',
      'accepted',
    );
    await expectNoHorizontalOverflow(page);
  });

  test('the receipt tells me what I sent, when, and gives me a reference I can quote', async ({
    page,
  }) => {
    await openFixture(page, 'request-info');
    await signWithTypedName(page);
    await submitControl(page).click();

    const sealed = receipt(page);
    await expect(sealed).toBeVisible();

    // What was sent.
    await expect
      .soft(sealed, 'the receipt never says which form or which answers were sent')
      .toContainText(/Tell us about the visit|Your feedback|Your response/i);

    // When.
    await expect
      .soft(sealed, 'the receipt never says when the record was sent')
      .toContainText(
        /\b(?:19|20)\d{2}\b|\b\d{1,2}:\d{2}\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i,
      );

    // A reference a person can quote: a short record id, not the report digest.
    const reference = sealed.locator('[data-receipt-record-id-value]');
    await expect(reference).toBeVisible();
    await expect
      .soft(reference, 'the receipt calls a 64-character SHA-256 digest the reference')
      .not.toHaveText(/^[0-9a-f]{64}$/);
    const confirmation = sealed.locator('[data-receipt-confirmation]');
    await expect
      .soft(
        confirmation,
        'a raw hash is printed in the confirmation, before the person asks for the proof',
      )
      .not.toContainText(/[0-9a-f]{64}/);

    // No hash and no JSON on screen: the digest and the canonical body live behind the proof
    // disclosure, not in the confirmation. (The disclosure may be opened on request.)
    await expect(sealed.locator('[data-receipt-hash]')).not.toBeVisible();
    await expect(sealed.locator('pre')).not.toBeVisible();
    await expect(sealed.locator('details')).not.toHaveAttribute('open', '');
  });

  test('in Arabic the form reads right-to-left and speaks Arabic', async ({ page }) => {
    await openFixture(page, 'signup');
    await switchLocale(page, 'ar');

    // The page and the form declare the language and direction a screen reader needs.
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
    await expect(page.locator('[data-locale="ar"]').first()).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('[data-locale="ar"]').first()).toHaveAttribute('lang', 'ar');

    // Labels and the action a thumb presses are the document's own Arabic.
    await expect(fieldLabel(page, 'f_full_name')).toContainText(/[\u0600-\u06FF]/u);
    await expect(page.locator('[data-wizard-submit]')).toHaveText('إرسال');

    // A validation message is Arabic too, not English text inside an Arabic shell.
    const email = fieldControl(page, 'f_email');
    await email.fill('nope');
    await email.blur();
    await expect(errorSummary(page)).toContainText(/[\u0600-\u06FF]/u);

    // The page heading above the form is host copy, and it stayed English. A person in Arabic
    // still meets an English title, which is the one untranslated label on the screen.
    await expect
      .soft(page.getByRole('heading', { level: 1 }), 'the page title stayed English in Arabic')
      .toContainText(/[\u0600-\u06FF]/u);
  });

  test('every page I visit passes an automated WCAG 2.2 AA check', async ({ page }) => {
    // The three screens the filler already visits, in the order the journey meets them. The
    // Storybook sweep audits each control alone; this one audits the document the host composed,
    // so a landmark or heading defect the app bar introduces is in scope.
    const screens: readonly { name: string; open: () => Promise<void> }[] = [
      {
        name: 'the sign-up form',
        open: async () => {
          await openFixture(page, 'signup');
        },
      },
      {
        name: 'the array step',
        open: async () => {
          await openFixture(page, 'site-visit');
          await openStep(page, 'Rooms and measures');
        },
      },
      {
        name: 'the branching step',
        open: async () => {
          await openFixture(page, 'request-info');
          // The seeded record has the pet branch on, which is the state the journey edits.
          await expect(fieldControl(page, 'f_pet_name')).toBeVisible();
        },
      },
    ];

    const failures: string[] = [];
    for (const screen of screens) {
      await screen.open();
      const violations = await axeViolations(page);
      failures.push(...violations.map((violation) => `${screen.name}: ${violation}`));
    }
    expect(failures, 'axe WCAG 2.2 AA violations across the filler journey').toEqual([]);
  });

  test('the short form has no dead end and fits a three-minute visit', async ({ page }) => {
    const journey = createJourney();

    await journey.step('open the request form', () => openFixture(page, 'request-info'));
    await journey.step('answer the reference', async () => {
      const reference = fieldControl(page, 'f_response_ref');
      await reference.fill('RESP-STOPWATCH');
      await reference.blur();
    });
    await journey.step('sign', () => signWithTypedName(page));
    await journey.step('send', async () => {
      await expect(submitControl(page)).toBeEnabled();
      await submitControl(page).click();
    });
    await journey.step('read the receipt', async () => {
      await expect(receipt(page)).toBeVisible();
    });

    expectWithinBudget(journey, FILLER_STEP_BUDGET, 'the filler');
    expect(journey.steps).toEqual([
      'open the request form',
      'answer the reference',
      'sign',
      'send',
      'read the receipt',
    ]);
    // No dead end: the final checkpoint is the receipt, and the form behind it is closed.
    await expect(page.locator('[data-receipt-outcome]')).toHaveAttribute(
      'data-receipt-outcome',
      'accepted',
    );
    await expect(page.locator('[data-sealed]')).toHaveCount(1);
  });
});
