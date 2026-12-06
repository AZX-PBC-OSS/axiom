import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { openFixture, pageTab } from './journeys.js';

/**
 * The preview's validation loop in a real browser.
 *
 * The unit lane proves what the pane renders from a draft; these journeys prove the loop an
 * author actually runs: write a check in the Checks tab, meet it in Preview, follow the
 * announcement back to the control that failed, and watch the browser paint the failure in the
 * danger colour. A stylesheet assertion is a computed style here, never a source scrape. The
 * last journey is the other half of the same promise: a draft nobody has finished translating is
 * still a form the author can fill in, and only the publish gate refuses it.
 */

/** Starts a new form from the gallery's blank card. */
async function openBlank(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Admin Studio' })).toBeVisible();
  await page.locator('[data-blank]').click();
  await expect(page.locator('[data-region="questions"]')).toBeVisible();
}

/** One tray tile, by the stable identity its button carries. */
async function addTile(page: Page, item: string): Promise<void> {
  await pageTab(page, 'Questions').click();
  await page.locator(`[data-tray-item="${item}"]`).click();
}

/** The colour one `--ax-*` token resolves to in this browser. */
async function tokenColour(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const swatch = document.createElement('span');
    swatch.style.color = `var(${name})`;
    document.body.append(swatch);
    const colour = getComputedStyle(swatch).color;
    swatch.remove();
    return colour;
  }, token);
}

/** One binding's wrapper in the live preview. */
function binding(page: Page, fieldId: string): Locator {
  return page.locator(`[data-preview-binding="${fieldId}"]`);
}

/** The announced summary of every blocking reason. */
function issues(page: Page): Locator {
  return page.locator('[data-studio-preview] [data-preview-issues]');
}

/** Writes one check over the form's first number, failing below the value stated. */
async function addQuantityCheck(page: Page, message: string): Promise<void> {
  await pageTab(page, 'Checks').click();
  await page.locator('#new-rule-template').selectOption('check');
  await page.locator('#new-rule-message').fill(message);
  const builder = page.locator('[data-rule-builder]');
  await builder
    .getByRole('combobox', { name: 'Question', exact: true })
    .selectOption('f_whole_number');
  await builder.getByRole('combobox', { name: 'Is', exact: true }).selectOption('greater_or_equal');
  await builder.getByRole('textbox', { name: 'Value', exact: true }).fill('1');
  await builder.getByRole('button', { name: 'Add check', exact: true }).click();
}

test.describe('the preview’s validation loop', () => {
  test('announces a failing check in the danger colour, links it, and clears when answered', async ({
    page,
  }) => {
    await openBlank(page);
    await addTile(page, 'whole_number');
    await addQuantityCheck(page, 'Enter at least one item.');

    await pageTab(page, 'Preview').click();
    const number = binding(page, 'f_whole_number').locator('input');
    await number.fill('0');

    const summary = issues(page);
    await expect(summary).toBeVisible();
    // The box is an alert, painted in the danger colour, naming the field and the sentence.
    await expect(summary).toHaveAttribute('role', 'alert');
    await expect(summary.getByRole('button', { name: 'Whole number' })).toBeVisible();
    await expect(summary).toContainText('Enter at least one item.');
    const danger = await tokenColour(page, '--ax-danger');
    const info = await tokenColour(page, '--ax-info');
    expect(danger).not.toBe(info);
    // The border settles out of whatever transition the sheet declares, so the assertion polls
    // the computed colour rather than reading it mid-animation.
    await expect
      .poll(() => summary.evaluate((element) => getComputedStyle(element).borderColor))
      .toBe(danger);

    // The field itself is invalid, red, and carries the same sentence beside it.
    await expect(number).toHaveAttribute('aria-invalid', 'true');
    await expect
      .poll(() => number.evaluate((element) => getComputedStyle(element).borderColor))
      .toBe(danger);
    await expect(binding(page, 'f_whole_number')).toContainText('Enter at least one item.');

    // The summary's link reaches the control it names.
    await summary.getByRole('button', { name: 'Whole number' }).click();
    await expect(number).toBeFocused();

    // Answering the check clears the announcement and leaves the form ready.
    await number.fill('2');
    await expect(issues(page)).toHaveCount(0);
    await expect(page.locator('[data-preview-ready="true"]')).toBeVisible();
  });

  test('announces a refused submission gate with its own sentence', async ({ page }) => {
    await openBlank(page);
    await addTile(page, 'whole_number');

    await pageTab(page, 'Checks').click();
    await page.locator('#new-rule-template').selectOption('block-submission');
    await page.locator('#new-rule-message').fill('A number of at least one is required.');
    const builder = page.locator('[data-rule-builder]');
    await builder
      .getByRole('combobox', { name: 'Question', exact: true })
      .selectOption('f_whole_number');
    await builder
      .getByRole('combobox', { name: 'Is', exact: true })
      .selectOption('greater_or_equal');
    await builder.getByRole('textbox', { name: 'Value', exact: true }).fill('1');
    await builder.getByRole('button', { name: 'Add check', exact: true }).click();

    await pageTab(page, 'Preview').click();
    await binding(page, 'f_whole_number').locator('input').fill('0');

    const summary = issues(page);
    await expect(summary).toBeVisible();
    await expect(summary).toContainText('A number of at least one is required.');
  });

  test('edits an existing check’s message and previews the new sentence', async ({ page }) => {
    await openFixture(page, 'Multi-column request');
    await pageTab(page, 'Checks').click();
    await page
      .locator('[data-rule="r_quantity_positive"]')
      .getByRole('button', { name: /^Edit / })
      .click();
    await page.locator('#edit-rule-message').fill('Enter a quantity of at least one.');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('#edit-rule-message')).toHaveCount(0);

    await pageTab(page, 'Preview').click();
    await binding(page, 'f_quantity').locator('input').fill('0');
    await expect(issues(page)).toContainText('Enter a quantity of at least one.');
  });

  test('paints each callout tone in its own colour', async ({ page }) => {
    await openBlank(page);
    await pageTab(page, 'Source').click();
    await page.locator('#source-text').fill(CALLOUT_DOCUMENT);
    await page.getByRole('button', { name: 'Apply changes' }).click();
    await pageTab(page, 'Preview').click();

    const notes = page.locator('[data-studio-preview] aside[role="note"]');
    await expect(notes).toHaveCount(4);
    const tones = await notes.evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('data-tone')),
    );
    expect(tones).toEqual(['info', 'warning', 'danger', 'success']);
    const colours = await notes.evaluateAll((elements) =>
      elements.map((element) => getComputedStyle(element).borderInlineStartColor),
    );
    expect(new Set(colours).size).toBe(4);
    expect(colours[2]).toBe(await tokenColour(page, '--ax-danger'));
    expect(colours[0]).toBe(await tokenColour(page, '--ax-info'));
  });

  test('adds and works the capture tray shapes without a browser error', async ({ page }) => {
    const failures: string[] = [];
    page.on('pageerror', (error) => failures.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') failures.push(message.text());
    });

    await openBlank(page);
    await addTile(page, 'percentage');
    await addTile(page, 'time_window');
    await addTile(page, 'photos');
    await addTile(page, 'photo');
    await addTile(page, 'barcode');

    await pageTab(page, 'Preview').click();
    await binding(page, 'f_percentage').locator('input').fill('12.5');
    await binding(page, 'f_time_window').locator('select').selectOption('slot_morning');
    await binding(page, 'f_photos').getByRole('button', { name: 'Attach file' }).click();
    await expect(binding(page, 'f_photos').locator('ul[data-preview-media-list] li')).toHaveCount(
      1,
    );
    await binding(page, 'f_photo').getByRole('button', { name: 'Attach file' }).click();
    await expect(binding(page, 'f_photo').locator('output')).not.toHaveText('\u2014');
    await binding(page, 'f_barcode')
      .getByRole('button', { name: /^Scan barcode/ })
      .click();
    await expect(binding(page, 'f_barcode').locator('input')).toHaveValue('TRF-2026-0142');

    expect(failures).toEqual([]);
  });
});

/**
 * The form an unfinished translation still shows.
 *
 * Declaring a language nobody has written is publishing debt, not a broken draft: the author keeps
 * the interactive form they were editing, and only the publish gate reads the strict build that
 * the missing sentences refuse.
 */
test.describe('the preview of a draft with an untranslated language', () => {
  test('stays live and interactive while the publish gate blocks', async ({ page }) => {
    await openBlank(page);
    await addTile(page, 'whole_number');
    await addTile(page, 'short_text');
    await addQuantityCheck(page, 'Enter at least one item.');

    // A second language with no text in it: the strict build now refuses the draft.
    await pageTab(page, 'Translations').click();
    await page.getByLabel('Add a language', { exact: true }).fill('es');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.locator('[data-language="es"]')).toHaveCount(1);
    await expect(page.locator('[data-outstanding]')).toContainText(/sentences? need a translator/u);

    // The preview in that language is the live form, not a stale copy and not a list of names.
    await pageTab(page, 'Preview').click();
    await page.getByRole('button', { name: 'es', exact: true }).click();
    await expect(page.locator('[data-studio-preview="live"]')).toBeVisible();
    await expect(page.locator('[data-draft-diagnostics]')).toHaveCount(0);

    // Typing reaches the draft, and the check the author wrote evaluates against it.
    const number = binding(page, 'f_whole_number').locator('input');
    await number.fill('0');
    await expect(issues(page)).toContainText('Enter at least one item.');
    await number.fill('3');
    await expect(issues(page)).toHaveCount(0);
    await expect(page.locator('[data-preview-ready="true"]')).toBeVisible();

    // A principal's grant is read from the draft's own declarations.
    const note = binding(page, 'f_short_text').locator('input');
    await note.fill('Ada');

    // The session's own submission path answers for the record it holds.
    await page.locator('.ax-preview-actions button').click();
    await expect(page.locator('[data-preview-submit-note]')).not.toBeEmpty();

    await page.getByLabel('Vista previa como').selectOption('masked');
    await expect(note).toHaveValue('••••');
    await page.getByLabel('Vista previa como').selectOption('author');
    await expect(note).toHaveValue('Ada');

    // The gate reads the strict build, so the same draft is still not publishable.
    await pageTab(page, 'Publicar').click();
    await expect(page.locator('[data-publish="needs-translation"]')).toBeVisible();
    await expect(page.locator('[data-publish="ready"]')).toHaveCount(0);
  });
});

/** One form with a callout per tone; the layout is what states the colour. */
const CALLOUT_DOCUMENT = JSON.stringify({
  schemaId: 'callout_tones',
  schemaVersion: 1,
  exprVersion: 1,
  locales: ['en'],
  defaultLocale: 'en',
  fields: [{ fieldId: 'f_note', primitive: 'string', control: 'text', labelKey: 'field.f_note' }],
  layout: [
    { kind: 'field', fieldId: 'f_note' },
    { kind: 'callout', tone: 'info', textKey: 'callout.info' },
    { kind: 'callout', tone: 'warning', textKey: 'callout.warning' },
    { kind: 'callout', tone: 'danger', textKey: 'callout.danger' },
    { kind: 'callout', tone: 'success', textKey: 'callout.success' },
  ],
  messages: {
    'field.f_note': { en: 'Note' },
    'callout.info': { en: 'Information' },
    'callout.warning': { en: 'Take care' },
    'callout.danger': { en: 'Stop here' },
    'callout.success': { en: 'All good' },
  },
});
