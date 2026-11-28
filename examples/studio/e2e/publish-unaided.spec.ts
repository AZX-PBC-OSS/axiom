import { expect, test } from '@playwright/test';
import { addBlock, card, pageTab, ruleBuilder } from './journeys.js';

/**
 * **An administrator publishes unaided** — template, two questions, one check, one translation,
 * evidence, publish, with no source file and no engineer.
 *
 * The gate's checklist is read through one number: `data-blocking-count` on the readiness
 * section. It answers "how many built-in checks still fail", so a repair must lower it and no
 * repair may raise it. The publish action lives in the header, which is what lets the journey
 * capture evidence on Tests and publish without hunting for the Publish page.
 *
 * The fixture is the regional-rate form because it declares two languages and its copy is
 * complete in both: a new check mints one English sentence, so exactly one translation is the
 * remaining work and the completeness count proves it.
 */
test.describe('publishing unaided', () => {
  test('takes a template from an edit to a published edition', async ({ page }) => {
    await page.goto('/');
    await page.locator('[data-fixture="lookup_rates"]').click();
    await expect(page.locator('[data-document]')).toBeVisible();

    const checklist = page.locator('[data-readiness][data-blocking-count]');
    const blocking = async (): Promise<number> => {
      const value = await checklist.getAttribute('data-blocking-count');
      if (value === null) throw new Error('the readiness checklist did not paint a count');
      return Number(value);
    };

    // Two questions, renamed in the rail the row opens.
    await card(page, 'Region').locator('.studio-row__label').click();
    const region = page
      .locator('[data-region="rail"]')
      .getByRole('textbox', { name: /^Question/u });
    await region.fill('Service region');
    await region.press('Enter');
    await expect(card(page, 'Service region')).toBeVisible();

    await card(page, 'Quantity').locator('.studio-row__label').click();
    const quantity = page
      .locator('[data-region="rail"]')
      .getByRole('textbox', { name: /^Question/u });
    await quantity.fill('Units required');
    await quantity.press('Enter');
    await expect(card(page, 'Units required')).toBeVisible();

    // One real check: a comparison the compiler writes and a sentence a respondent reads.
    await pageTab(page, 'Checks').click();
    await page.locator('#new-rule-template').selectOption('check');
    await page.locator('#new-rule-message').fill('Units must be at least five.');
    const builder = ruleBuilder(page);
    await builder
      .getByRole('combobox', { name: 'Question', exact: true })
      .selectOption('f_quantity');
    await builder
      .getByRole('combobox', { name: 'Is', exact: true })
      .selectOption('greater_or_equal');
    await builder.getByRole('textbox', { name: 'Value', exact: true }).fill('5');
    await expect(builder.getByRole('button', { name: /^Add check$/u })).toBeEnabled();
    await builder.getByRole('button', { name: /^Add check$/u }).click();

    // It is a rule in the list, and its sentence — not its catalogue key — is rendered.
    const rules = page.locator('[data-rule-list]');
    await expect(rules).toContainText('Units required');
    await expect(rules).toContainText('Units must be at least five.');

    const authored = await blocking();
    expect(authored).toBeGreaterThan(0);

    // One translation, typed where the work is listed.
    await pageTab(page, 'Translations').click();
    await expect(page.locator('[data-translation-completeness]')).toContainText(
      /Translated: \d+ of \d+/u,
    );
    const row = page.locator('[data-translation-row]').first();
    await expect(row).toBeVisible();
    const entry = row.getByRole('textbox');
    await entry.fill('Las unidades deben ser al menos cinco.');
    await entry.press('Enter');

    const translated = await blocking();
    expect(translated).toBeLessThan(authored);

    // The new check's branches are the gate's own suggested cases; one action writes them all.
    await pageTab(page, 'Publish').click();
    const addAll = page.locator('[data-add-all-cases]');
    if ((await addAll.count()) > 0) await addAll.click();
    // A behaviour change states the edition it continues. The remaining blocker is the version,
    // and the author's repair is to start the next edition; publishing stays a separate decision.
    if ((await checklist.getAttribute('data-blocking-count')) !== '0') {
      const advance = page.locator('[data-advance-edition]');
      if ((await advance.count()) > 0) await advance.click();
    }
    await expect(checklist).toHaveAttribute('data-blocking-count', '0');

    // Evidence, captured and replayed on the Tests page, keeps the same answer.
    await pageTab(page, 'Tests').click();
    await page.getByRole('button', { name: 'Save these answers as a test', exact: true }).click();
    await expect(page.locator('[data-run-note]')).not.toHaveText('');
    await page.getByRole('button', { name: 'Run the tests', exact: true }).click();

    await expect(checklist).toHaveAttribute('data-blocking-count', '0');
    const publish = page.locator('[data-publish]');
    await expect(publish).toHaveAttribute('data-publish', 'ready');
    const action = page.locator('[data-publish-action]');
    await expect(action).toBeEnabled();
    await action.click();
    // The fixture is edition 1; the new check is a behaviour change, so the edition the author
    // started above is 2. The receipt names the edition that was actually published.
    await expect(page.locator('[data-published-edition="2"]')).toBeVisible();
  });

  test('adds a page and a check that both land and compile', async ({ page }) => {
    await page.goto('/');
    await page.locator('[data-template="time_window_booking"]').click();

    // A page after a question exists: the palette's composition states which command a draft
    // takes, and a wizard that is already there is a step, not a second wizard.
    await addBlock(page, /^Page/, 'Add page', { Title: 'Supervisor review' });
    await pageTab(page, 'Source').click();
    await expect(page.locator('#source-text')).toHaveValue(/"stepId":\s*"s_page_1"/u);
    await expect(page.locator('#source-text')).toHaveValue(/Supervisor review|step\.page_1/u);

    // The check lands as a rule with its message, and the draft still builds.
    await pageTab(page, 'Checks').click();
    await page.locator('#new-rule-template').selectOption('check');
    await page.locator('#new-rule-message').fill('Every request needs a title.');
    const builder = ruleBuilder(page);
    await builder
      .getByRole('combobox', { name: 'Question', exact: true })
      .selectOption('f_request_title');
    await builder.getByRole('combobox', { name: 'Is', exact: true }).selectOption('is_empty');
    await builder.getByRole('button', { name: /^Add check$/u }).click();
    await expect(page.locator('[data-rule-list]')).toContainText('Every request needs a title.');
    await expect(page.locator('[data-rule-list] [data-rule]')).not.toHaveCount(0);

    await pageTab(page, 'Source').click();
    await expect(page.locator('#source-text')).toHaveValue(/f_request_title/u);
  });
});
