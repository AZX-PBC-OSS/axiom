import { expect, test } from '@playwright/test';
import { ADMIN_STEP_BUDGET, createJourney, expectWithinBudget } from '../support/journey.js';
import { STUDIO_ORIGIN } from '../support/origins.js';
import {
  addAllSuggestedCases,
  addBlock,
  addLocale,
  addPage,
  addRequireRule,
  addShowHideRule,
  addTable,
  advanceEdition,
  captureRecord,
  evidenceRepairs,
  expectNamedChange,
  expectNoDiagnosticsWall,
  expectNoSourceOrJson,
  expectPublished,
  expectRefusalsHaveJumps,
  fillBinding,
  fillInspector,
  historyControl,
  inspectorTab,
  openFixture,
  openPreview,
  openPreviewStep,
  openSection,
  openStudio,
  openTemplate,
  outstandingCount,
  previewAnswerStatement,
  previewField,
  previewProblemCount,
  publishForm,
  publishGaps,
  removeQuestion,
  ruleCommit,
  selectField,
  settleOn,
  sourceDocument,
  translationRow,
} from '../support/studio.js';

/**
 * **The administrator.**
 *
 * One operator, no manual, six change requests: a photo requirement, a label and its Spanish
 * translation, a conditional reason, a line-item table with a total, a uniqueness rule with a
 * localised message, and a supervisor-only page. Then publish. Every step must name what it did
 * in the change ledger, every refusal must be a diagnostic row with a go-to, and none of the six
 * templates may open on a diagnostics wall.
 *
 * A case that fails here fails on the product's own surface; it is not skipped and it is not
 * routed around the broken path. Where the capability is genuinely absent the suite says so in a
 * named `test.fail`; the Studio's broken controls are ordinary failures, because the control is
 * offered and does not work.
 *
 * The shell this drives is the rebuilt one: a tray of intent tiles that adds a question in one
 * click, a canvas of rows, a rail mounted on the selected row, and seven page tabs. The preview
 * and the translations are tabs, not panes — force-mounted, so their state survives a switch, but
 * visible only when activated. A helper therefore activates the tab before it clicks a control,
 * and reads a hidden panel only for the text and the counts a mounted panel can still answer.
 */
test.use({
  baseURL: STUDIO_ORIGIN,
  viewport: { width: 1440, height: 900 },
});

const TEMPLATES = [
  'intake_request',
  'site_visit',
  'quote_lines',
  'feedback_survey',
  'time_window_booking',
  'branching_questionnaire',
] as const;

test.describe('the Admin Studio', () => {
  for (const id of TEMPLATES) {
    test(`template ${id} opens on its form, not a diagnostics wall`, async ({ page }) => {
      await openTemplate(page, id);
      await expectNoDiagnosticsWall(page);
    });
  }

  test('creates a form from a template', async ({ page }) => {
    await openStudio(page);
    await expect(page.locator('[data-template]')).toHaveCount(TEMPLATES.length);

    await page.locator('[data-template="quote_lines"]').click();
    const header = page.locator('[data-studio-header]');
    await expect(header).toContainText('Quote with line items');
    // The header states the name and the edition a person understands, never the schema id:
    // `s_quote_lines` is an identifier for the compiler, and the old docbar showing it here was
    // the developer-surface leak this rebuild removed.
    await expect(header).not.toContainText('s_quote_lines');
    await expectNoDiagnosticsWall(page);
  });

  test('each authoring step is named in the change ledger', async ({ page }) => {
    await openTemplate(page, 'time_window_booking');

    // The tile adds the question and opens the rail on it; the rail's "Question" row is where the
    // author writes the text the ledger will name. The field id is minted from the tile's label,
    // so the rule below targets what the canvas actually holds rather than the words typed here.
    const additionalNote = await addBlock(page, 'long_text', 'Additional note');
    await settleOn(page, 'fieldAdded');
    await expectNamedChange(page, 'fieldAdded', 'Additional note');

    await selectField(page, 'f_notes');
    await fillInspector(page, 'Question', 'Visit notes');
    await settleOn(page, 'labelChanged');
    await expectNamedChange(page, 'labelChanged', 'Visit notes');

    await openSection(page, 'Checks');
    await page.locator('#new-rule-template').selectOption('show-hide');
    await page
      .locator('[data-rule-builder] select[id$="-show-field"]')
      .selectOption(additionalNote);
    const commit = ruleCommit(page);
    await expect(commit).toBeEnabled();
    await commit.click();
    await settleOn(page, 'ruleAdded');
    await expectNamedChange(page, 'ruleAdded', 'Check added');
  });

  test('adds a photo requirement with minItems: 1', async ({ page }) => {
    await openTemplate(page, 'time_window_booking');

    const photographs = await addBlock(page, 'photos', 'Site photographs');
    await settleOn(page, 'fieldAdded');
    await expectNamedChange(page, 'fieldAdded', 'Site photographs');

    await selectField(page, photographs);
    await openPreview(page);
    await expect(page.locator('[data-preview-ready]')).toContainText(/1 (problem|blocker)/i);

    // The bounds row commits on Enter, like every other rail row; there is no separate "apply".
    await selectField(page, photographs);
    await fillInspector(page, 'Minimum entries', '1');

    // The bound is the gate's business: once it is stated, the preview counts a second problem.
    // The preview's own announcement retries until it re-evaluates, so the absence of a refusal is
    // asserted after the count has moved rather than before it.
    await openPreview(page);
    await expect(page.locator('[data-preview-ready]')).toContainText(/2 (problems|blockers)/i);
    await expect(page.locator('[data-refusal]:visible')).toHaveCount(0);
  });

  test('sets a label and its Spanish translation', async ({ page }) => {
    await openTemplate(page, 'time_window_booking');

    // Declaring a language is the Translations page's own language bar now; the inspector's
    // comma-separated list is gone with the pane that carried it.
    await openSection(page, 'Translations');
    await addLocale(page, 'es');
    await settleOn(page, 'localeAdded');

    const outstanding = page.locator('[data-outstanding]');
    await expect(outstanding).toContainText(/sentences? need a translator/i);
    const beforeTranslate = await outstandingCount(page);
    expect(beforeTranslate).toBeGreaterThan(0);

    // The panel's one convenience writes the English text under the Spanish tag and says exactly
    // that: copied text a translator must replace. It never calls the catalogue complete — the old
    // "every language is complete" claim is gone — and the copied count is the debt it states.
    await page.locator('[data-copy-english]').click();
    await expect(outstanding).toHaveAttribute('data-missing-count', '0');
    await expect(outstanding).toHaveAttribute('data-copied-count', String(beforeTranslate));
    await expect(outstanding).toContainText(/copied sentences? still need a translator/i);

    // One person's sentence replaces one copied row: the count moves in the right direction and
    // the rail states the text the document now holds.
    await selectField(page, 'f_notes');
    await inspectorTab(page, 'Translations');
    await fillInspector(page, 'Label in es', 'Notas de la visita');
    await expect(outstanding).toHaveAttribute(
      'data-outstanding-count',
      String(beforeTranslate - 1),
    );
    await expect(outstanding).toContainText(/copied sentences? still need a translator/i);

    // The ledger is read while the page's own words are still English: choosing `es` in the
    // preview switches the whole chrome, and a tab named "Publish" no longer exists on it.
    await expectNamedChange(page, 'localeAdded', 'es');

    // The preview in Spanish is the same artifact with the translated catalogue. Every slot has
    // text (one of them a person's), so the strict build stands and the form is the one a device
    // receives.
    await openPreview(page);
    await expect(page.locator('[data-studio-preview]')).toHaveAttribute(
      'data-studio-preview',
      'strict',
    );
    const localeNav = page
      .locator('nav')
      .filter({ has: page.getByRole('button', { name: 'es', exact: true }) })
      .first();
    await localeNav.getByRole('button', { name: 'es', exact: true }).click();
    await expect(page.locator('[data-preview-binding="f_notes"] label')).toContainText(
      'Notas de la visita',
    );
  });

  test('asks for a reason only while work is incomplete', async ({ page }) => {
    await openTemplate(page, 'time_window_booking');

    const workComplete = await addBlock(page, 'yes_no', 'Work complete');
    const reason = await addBlock(page, 'long_text', 'Reason');
    await settleOn(page, 'fieldAdded');
    await expectNamedChange(page, 'fieldAdded', 'Work complete');
    await expectNamedChange(page, 'fieldAdded', 'Reason');

    await openSection(page, 'Checks');
    await page.locator('#new-rule-template').selectOption('show-hide');
    await page.locator('[data-rule-builder] select[id$="-show-field"]').selectOption(reason);
    await page
      .locator('[data-rule-builder] .axb-condition select[id$="-field"]')
      .first()
      .selectOption(workComplete);
    await page
      .locator('[data-rule-builder] .axb-condition select[id$="-operator"]')
      .first()
      .selectOption('equals');
    await page
      .locator('[data-rule-builder] .axb-condition .axb-operand select')
      .last()
      .selectOption('false');

    const commit = ruleCommit(page);
    await expect(commit).toBeEnabled();
    await commit.click();
    await settleOn(page, 'ruleAdded');
    await expectNamedChange(page, 'ruleAdded', 'Check added');

    // Live: the reason is on screen while the work is incomplete, and gone the moment it is not.
    await openPreview(page);
    await expect(page.locator(`[data-preview-binding="${reason}"]`)).toHaveCount(1);
    await page.locator(`[data-preview-binding="${workComplete}"] input[type="checkbox"]`).check();
    await expect(page.locator(`[data-preview-binding="${reason}"]`)).toHaveCount(0);
  });

  /**
   * The administrator's fifth task is a line-item table with a total.
   *
   * The tray's table tile asks for the columns, the rail edits them afterwards, and the preview
   * paints the rows the document declares. The total is the document's own computed field, so a
   * row entered in the preview moves it just as it will on a device. The same authored table
   * carries the uniqueness check, which is the other half of the capability a table unlocks.
   */
  test('adds a line-item table with a total', async ({ page }) => {
    await openTemplate(page, 'time_window_booking');

    const table = await addTable(page, 'Charge lines', [
      { name: 'Description', type: 'text' },
      { name: 'Amount', type: 'money' },
    ]);
    await settleOn(page, 'fieldAdded');
    await expectNamedChange(page, 'fieldAdded', 'Charge lines');
    const amountColumn = table.columnIds[1];
    const descriptionColumn = table.columnIds[0];
    if (amountColumn === undefined || descriptionColumn === undefined) {
      throw new Error('the authored table kept fewer columns than the sheet stated');
    }

    // One canvas row, and its type chip states how many columns it holds.
    const tableRow = page.locator(`[data-question-row="${table.fieldId}"]`);
    await expect(tableRow).toContainText('Table · 2 columns');

    // The change ledger is on another tab; the tray is only visible on Questions, so the next
    // authoring step returns there before it reaches for a tile.
    await openSection(page, 'Questions');
    // A money question is the target the total is written into; the tile mints its id from
    // "Money", so the returned id is what the rule selects even though the label says "Charge
    // total".
    const total = await addBlock(page, 'money', 'Charge total');
    await settleOn(page, 'fieldAdded');
    await expectNamedChange(page, 'fieldAdded', 'Charge total');

    // The total: a compute over the authored table's amount column.
    await openSection(page, 'Checks');
    const builder = page.locator('[data-rule-builder]');
    await page.locator('#new-rule-template').selectOption('calculate-total');
    await builder.locator('select[id$="-total-target"]').selectOption(total);
    await builder.locator('select[id$="-total-table"]').selectOption(table.fieldId);
    await builder.locator('select[id$="-total-column"]').selectOption(amountColumn);
    const commit = ruleCommit(page);
    await expect(commit).toBeEnabled();
    await commit.click();
    await settleOn(page, 'ruleAdded');
    await expectNamedChange(page, 'ruleAdded', 'Check added');

    // The uniqueness case runs over the authored table too: its description column must be
    // different on every row. The ledger is on Publish, so the Checks page is activated again
    // before its controls are reached.
    await openSection(page, 'Checks');
    await page.locator('#new-rule-template').selectOption('no-duplicate');
    await builder.locator('select[id$="-unique-table"]').selectOption(table.fieldId);
    await builder.locator('select[id$="-unique-column"]').selectOption(descriptionColumn);
    await page.locator('#new-rule-message').fill('Every charge needs its own description.');
    const uniqueCommit = ruleCommit(page);
    await expect(uniqueCommit).toBeEnabled();
    await uniqueCommit.click();
    await expect(page.locator('[data-refusal]:visible')).toHaveCount(0);

    // The rail edits the columns afterwards: add, rename, remove one no rule reads.
    await selectField(page, table.fieldId);
    const rail = page.locator('[data-region="rail"]');
    await rail.getByRole('button', { name: 'Add column', exact: true }).click();
    await expect(rail.locator('[data-column]')).toHaveCount(3);
    const addedColumn = rail.locator('[data-column]').nth(2);
    const addedName = addedColumn.getByLabel('Column 3 name', { exact: true });
    await addedName.fill('Notes');
    await addedName.press('Enter');
    await expect(addedName).toHaveValue('Notes');
    await rail.getByRole('button', { name: 'Remove column 3', exact: true }).click();
    await expect(rail.locator('[data-column]')).toHaveCount(2);

    // The amount column is read by the total rule, so the store refuses its removal and names
    // the expression that still reads it.
    await rail.getByRole('button', { name: 'Remove column 2', exact: true }).click();
    const refusal = page.locator('[data-refusal]:visible');
    await expect(refusal).toHaveCount(1);
    await expect(refusal).toContainText(/f_amount|reads|rule/i);
    await expect(rail.locator('[data-column]')).toHaveCount(2);

    // A successful edit clears the attempted removal's refusal: the preview below states the
    // draft, not an action the store already declined.
    await rail.getByRole('button', { name: 'Add column', exact: true }).click();
    await rail.getByRole('button', { name: 'Remove column 3', exact: true }).click();
    await expect(page.locator('[data-refusal]:visible')).toHaveCount(0);

    // The preview paints real rows, and the computed total moves with them.
    await openPreview(page);
    const records = page.locator(`[data-records="${table.fieldId}"]`);
    await expect(records).toBeVisible();
    await expect(records.locator('[data-row]')).toHaveCount(0);
    await records.getByRole('button', { name: 'Add row', exact: true }).click();
    await expect(records.locator('[data-row]')).toHaveCount(1);
    const rowAmount = (position: number) =>
      records
        .locator('[data-row]')
        .nth(position)
        .locator(`[data-preview-binding="${amountColumn}"] input`);
    await rowAmount(0).fill('10');
    await expect(page.locator(`[data-preview-binding="${total}"] input`)).toHaveValue('10.00');
    await records.getByRole('button', { name: 'Add row', exact: true }).click();
    await expect(records.locator('[data-row]')).toHaveCount(2);
    await rowAmount(1).fill('5');
    await expect(page.locator(`[data-preview-binding="${total}"] input`)).toHaveValue('15.00');
    // The evidence image holds the authored rows and the total under them: a taller viewport
    // gives the whole preview one frame, because the page itself scrolls in its own column.
    await page.setViewportSize({ width: 1440, height: 1500 });
    await page.locator(`[data-records="${table.fieldId}"]`).scrollIntoViewIfNeeded();
    await page.screenshot({
      path: 'test-results/personas/administrator-line-items.png',
      fullPage: false,
    });
  });

  test('adds a uniqueness rule with a localised message', async ({ page }) => {
    await openTemplate(page, 'quote_lines');

    await openSection(page, 'Checks');
    const builder = page.locator('[data-rule-builder]');
    await page.locator('#new-rule-template').selectOption('no-duplicate');
    await builder.locator('select[id$="-unique-table"]').selectOption('f_lines');
    await builder.locator('select[id$="-unique-column"]').selectOption('f_line_code');
    await builder.locator('input[id$="-rule-id"]').fill('r_codes_unique');
    await page.locator('#new-rule-message').fill('Every code must appear once.');

    const commit = ruleCommit(page);
    await expect(commit).toBeEnabled();
    await commit.click();
    await settleOn(page, 'ruleAdded');

    await expect(page.locator('[data-refusal]:visible')).toHaveCount(0);
    await expectNamedChange(page, 'ruleAdded', 'Check added');

    // The message lives in the same locale matrix as every other string: declare Spanish, find the
    // row the rule's sentence owns, and write the translation there. It is found by the sentence,
    // not by a key the test would have to know how the store mints it.
    await addLocale(page, 'es');
    const row = translationRow(page, 'es', 'Every code must appear once.');
    await expect(row).toHaveCount(1);
    const missing = Number(
      await page.locator('[data-outstanding]').getAttribute('data-missing-count'),
    );
    expect(missing).toBeGreaterThan(0);

    await row.locator('input').fill('Cada código debe aparecer una vez.');
    await row.locator('input').press('Enter');
    await expect(page.locator('[data-outstanding]')).toHaveAttribute(
      'data-missing-count',
      String(missing - 1),
    );
    // A sentence with a translator's text stops being outstanding work …
    await expect(row).toHaveCount(0);
    // … and the catalogue holds it: the Source page shows the bytes the compiler reads, read
    // through the file its Download action hands over because the editor paints only the lines
    // on screen.
    await openSection(page, 'Source');
    expect(await sourceDocument(page)).toContain('Cada código debe aparecer una vez.');
  });

  test('adds a supervisor-only page', async ({ page }) => {
    await openTemplate(page, 'branching_questionnaire');

    // The natural path: make a page, then restrict it.
    await addPage(page, 'Supervision');
    await expect(page.locator('[data-refusal]:visible')).toHaveCount(0);

    // A step with no questions cannot be restricted — the control states that prerequisite instead
    // of writing a rule over nothing — so the page is given the question it is a page for. The
    // tray places it inside the selected page, which is what makes the restriction land on it.
    await addBlock(page, 'long_text', 'Supervisor note');
    await settleOn(page, 'fieldAdded');
    await expectNamedChange(page, 'fieldAdded', 'Supervisor note');

    await openSection(page, 'Checks');
    await expect(page.locator('#capability-section')).toContainText('Supervision');
    await page.locator('#capability-section').selectOption({ label: 'Supervision' });
    await page.locator('#capability-id').fill('supervisor');
    await page.getByRole('button', { name: /Apply the permission|Restrict the page/ }).click();
    await settleOn(page, 'ruleAdded');
    await expect(page.locator('[data-refusal]:visible')).toHaveCount(0);
    await expect(page.locator('[data-rule-list]')).toContainText(/has_cap\(["']supervisor["']\)/);
  });

  test('an existing page can be restricted to a capability', async ({ page }) => {
    await openTemplate(page, 'branching_questionnaire');

    await openSection(page, 'Checks');
    await page.locator('#capability-section').selectOption('step_main');
    await page.locator('#capability-id').fill('supervisor');
    await page.getByRole('button', { name: /Apply the permission|Restrict the page/ }).click();
    await settleOn(page, 'ruleAdded');

    await expect(page.locator('[data-refusal]:visible')).toHaveCount(0);
    await expect(page.locator('[data-rule-list]')).toContainText(/has_cap\(["']supervisor["']\)/);
    await expectNamedChange(page, 'ruleAdded', 'Check added');
  });

  test('every refusal is a diagnostic row with a go-to', async ({ page }) => {
    await openTemplate(page, 'time_window_booking');
    await openSection(page, 'Checks');

    // Two checks under one id. The store refuses the second rather than renumbering it, and that
    // refusal is what this case reads: a page that offers a rule id field owes the author the
    // refusal when the id is taken. (Adding a page used to be the vehicle; the rebuilt store
    // accepts a page anywhere in the layout, so it no longer refuses.)
    await page.locator('#new-rule-template').selectOption('show-hide');
    await page.locator('[data-rule-builder] select[id$="-show-field"]').selectOption('f_notes');
    await page.locator('[data-rule-builder] input[id$="-rule-id"]').fill('r_dup');
    await ruleCommit(page).click();
    await settleOn(page, 'ruleAdded');

    await page.locator('#new-rule-template').selectOption('show-hide');
    await page.locator('[data-rule-builder] select[id$="-show-field"]').selectOption('f_notes');
    await page.locator('[data-rule-builder] input[id$="-rule-id"]').fill('r_dup');
    await ruleCommit(page).click();

    const refusal = page.locator('[data-refusal]:visible');
    await expect(refusal).toHaveCount(1);
    await expect(refusal).toHaveAttribute('role', 'alert');
    expect(await refusal.getAttribute('data-refusal-path')).toBeTruthy();
    await expectRefusalsHaveJumps(page);
  });

  test('publishes a proven draft and states its edition and behaviour', async ({ page }) => {
    await openFixture(page, 'multi_column_request');

    // Two records: both checks fire on the first, neither on the second. A record is captured as
    // evidence from the Tests page, which is where the case is saved; the values stay in the
    // mounted preview across the switch.
    await fillBinding(page, 'f_quantity', '0');
    await fillBinding(page, 'f_budget', '2000');
    await captureRecord(page);
    await fillBinding(page, 'f_quantity', '1');
    await fillBinding(page, 'f_budget', '500');
    await captureRecord(page);

    await expect(page.locator('[data-readiness]').first()).toHaveAttribute(
      'data-readiness',
      'ready',
    );

    const publish = page.locator('[data-publish-action]');
    await expect(publish).toBeEnabled();
    await publish.click();

    const published = page.locator('[data-published-edition]');
    await expect(published).toBeVisible();
    await expect(published).toContainText(/Published (v|version) 1/i);
    const hash = await published.getAttribute('data-published-hash');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

/**
 * **The administrator building a company form.**
 *
 * These are the same operator and the same studio, but the goals are the ones a person states
 * while building: rename this question and show me the change, make this section appear only
 * when it matters, add up the table, translate the sentence, preview with a sample record,
 * publish with the edition named. Every control is the visual one: the tray, the canvas, the
 * rail, the rule builder, the translation row and the publish checklist. The Source tab is not
 * opened and no JSON is pasted; the final case asserts exactly that, because a build that needs
 * a developer is not a build this persona can perform.
 */
test.describe('building a company form, by hand', () => {
  test('renaming a question from a template shows up in the change ledger', async ({ page }) => {
    await openTemplate(page, 'time_window_booking');

    await selectField(page, 'f_notes');
    await fillInspector(page, 'Question', 'Visit notes');
    await settleOn(page, 'labelChanged');

    // The ledger names the text the author typed, in both languages it changed.
    await expectNamedChange(page, 'labelChanged', 'Visit notes');
  });

  test('a conditional field, a required check and a priced table all work in the preview', async ({
    page,
  }) => {
    await openTemplate(page, 'time_window_booking');

    const workComplete = await addBlock(page, 'yes_no', 'Work complete');
    const reason = await addBlock(page, 'long_text', 'Reason');
    await settleOn(page, 'fieldAdded');
    await expectNamedChange(page, 'fieldAdded', 'Work complete');
    await expectNamedChange(page, 'fieldAdded', 'Reason');

    // One required check and one condition, both written in the visual builder.
    await addRequireRule(page, 'f_notes');
    await addShowHideRule(page, reason, workComplete, 'equals', 'false');
    await expectNamedChange(page, 'ruleAdded', 'Check added');

    // The condition works: the reason is on screen until the work is complete.
    await openPreview(page);
    await expect(previewField(page, reason)).toBeVisible();
    const complete = page.locator(
      `[data-preview-binding="${workComplete}"] input[type="checkbox"]`,
    );
    await complete.check();
    await expect(previewField(page, reason)).toHaveCount(0);
    await complete.uncheck();
    await expect(previewField(page, reason)).toBeVisible();

    // The required check works: the preview's own problem count moves with the answer.
    const withEmptyNotes = await previewProblemCount(page);
    const notes = page.locator('[data-preview-binding="f_notes"] textarea');
    await notes.fill('All good');
    await expect.poll(async () => previewProblemCount(page)).toBe(withEmptyNotes - 1);
    await notes.fill('');
    await notes.blur();
    await expect(notes).toHaveValue('');
    let afterClear = withEmptyNotes - 1;
    await expect
      .poll(
        async () => {
          afterClear = await previewProblemCount(page);
          return afterClear;
        },
        { timeout: 3_000 },
      )
      .not.toBe(withEmptyNotes - 1)
      .catch(() => undefined);
    expect
      .soft(
        afterClear,
        'emptying a required answer in the preview left the form ready instead of restoring the required problem',
      )
      .toBe(withEmptyNotes);

    // A table with a money column, a money total, and a compute over the column. The tray is the
    // Questions page's, so the author returns there before reaching for its table tile.
    await openSection(page, 'Questions');
    const table = await addTable(page, 'Charge lines', [
      { name: 'Description', type: 'text' },
      { name: 'Amount', type: 'money' },
    ]);
    await settleOn(page, 'fieldAdded');
    await expectNamedChange(page, 'fieldAdded', 'Charge lines');
    const amountColumn = table.columnIds[1];
    if (amountColumn === undefined) throw new Error('the table kept fewer columns than stated');

    // The ledger lives on Publish, so the tray is reached again from Questions.
    await openSection(page, 'Questions');
    const total = await addBlock(page, 'money', 'Charge total');
    await settleOn(page, 'fieldAdded');
    await expectNamedChange(page, 'fieldAdded', 'Charge total');

    await openSection(page, 'Checks');
    const builder = page.locator('[data-rule-builder]');
    await page.locator('#new-rule-template').selectOption('calculate-total');
    await builder.locator('select[id$="-total-target"]').selectOption(total);
    await builder.locator('select[id$="-total-table"]').selectOption(table.fieldId);
    await builder.locator('select[id$="-total-column"]').selectOption(amountColumn);
    const commit = ruleCommit(page);
    await expect(commit).toBeEnabled();
    await commit.click();
    await settleOn(page, 'ruleAdded');

    // The preview paints the rows and moves the computed total with them.
    await openPreview(page);
    const records = page.locator(`[data-records="${table.fieldId}"]`);
    await expect(records).toBeVisible();
    await records.getByRole('button', { name: 'Add row', exact: true }).click();
    await expect(records.locator('[data-row]')).toHaveCount(1);
    const amount = records
      .locator('[data-row]')
      .first()
      .locator(`[data-preview-binding="${amountColumn}"] input`);
    await amount.fill('10');
    await expect(page.locator(`[data-preview-binding="${total}"] input`)).toHaveValue('10.00');
  });

  test('adding a language shows the outstanding work, and one translation reduces it by one', async ({
    page,
  }) => {
    await openTemplate(page, 'time_window_booking');

    await addLocale(page, 'es');
    await settleOn(page, 'localeAdded');
    const outstanding = page.locator('[data-outstanding]');
    const before = await outstandingCount(page);
    expect(before).toBeGreaterThan(0);
    await expect(outstanding).toContainText(/sentences? need a translator/i);

    // One person's sentence replaces one row: the count falls by exactly one.
    const row = translationRow(page, 'es', 'People attending');
    await expect(row).toHaveCount(1);
    const input = row.locator('input');
    await input.fill('Personas asistentes');
    await input.press('Enter');
    await expect(outstanding).toHaveAttribute('data-outstanding-count', String(before - 1));
    await expect(row).toHaveCount(0);

    // The one sentence the person wrote survives a reload of the panel's derived work list: the
    // row is gone because it is no longer outstanding, not because the edit was discarded.
    await expect(page.locator('[data-outstanding]')).toContainText(/sentences? need a translator/i);
  });

  test('a question a condition reads cannot be deleted, and the refusal names what depends on it', async ({
    page,
  }) => {
    await openTemplate(page, 'time_window_booking');

    // A condition that reads the people count.
    await addShowHideRule(page, 'f_notes', 'f_attendees', 'greater_or_equal', '5');
    await expect(page.locator('[data-rule-list]')).toContainText(
      /Show Notes when People attending/i,
    );

    await removeQuestion(page, 'People attending');
    const refusal = page.locator('[data-refusal]:visible');
    await expect(refusal).toHaveCount(1);
    // The store names the expression that reads the question and the question itself.
    await expect(refusal).toContainText(/r_visible/);
    await expect(refusal).toContainText(/f_attendees/);
    await expectRefusalsHaveJumps(page);

    // The question is still on the canvas, and the check still reads it.
    await expect(page.locator('[data-question-row="f_attendees"]')).toHaveCount(1);
    await expect(page.locator('[data-rule-list]')).toContainText(/People attending/i);
  });

  test('previewing with sample answers shows the view those answers produce', async ({ page }) => {
    await openTemplate(page, 'quote_lines');
    await openPreview(page);

    await page.locator('[data-preview-binding="f_quote_ref"] input').fill('Q-100');
    await openPreviewStep(page, 'Lines');

    const records = page.locator('[data-records="f_lines"]');
    await records.getByRole('button', { name: 'Add row', exact: true }).click();
    const row = records.locator('[data-row]').first();
    await row.locator('[data-preview-binding="f_line_description"] input').fill('Labour');
    await row.locator('[data-preview-binding="f_quantity"] input').fill('2');
    await row.locator('[data-preview-binding="f_unit_price"] input').fill('50');

    // The sample answers produce the view: the controls hold the values the author typed, and
    // the line and the quote both total 100.00.
    await expect(row.locator('[data-preview-binding="f_line_description"] input')).toHaveValue(
      'Labour',
    );
    await expect(row.locator('[data-preview-binding="f_quantity"] input')).toHaveValue('2');
    await expect(row.locator('[data-preview-binding="f_unit_price"] input')).toHaveValue('50');
    await expect(row.locator('[data-preview-binding="f_line_total"] input')).toHaveValue('100.00');
    await expect(page.locator('[data-preview-binding="f_total"] input')).toHaveValue('100.00');

    // The preview paints the sample record but does not state which sample answers produced the
    // view. That is an accepted host feature gap (a collapsible record summary above the
    // preview), recorded in PERSONA-FINDINGS.md, not a publish-gate claim.
    await expect(previewAnswerStatement(page)).toHaveCount(0);
  });

  test('a form with an untested path cannot publish, and the offered case is meant to fix it', async ({
    page,
  }) => {
    await openTemplate(page, 'time_window_booking');
    await openSection(page, 'Publish');

    const action = page.locator('[data-publish-action]');
    await expect(action).toBeDisabled();
    const gaps = publishGaps(page);
    await expect(gaps.first()).toBeVisible();
    await expect(gaps.first()).toContainText(/test|check/i);

    // The reason names the check and the branch the gate still needs.
    const repair = evidenceRepairs(page).first();
    await expect(repair).toBeVisible();
    await expect(repair).toContainText(/r_slot_present/);

    // The one suggested case the product offers for this gap.
    await addAllSuggestedCases(page).click();

    await expect.soft(action, 'the suggested case did not make the form publishable').toBeEnabled();
    await expect
      .soft(gaps, 'a reason still stands after the suggested case was added')
      .toHaveCount(0);

    // What actually happened: the gate moved from "no case" to "no passing case". The offered
    // repair added the firing branch only, and the same button has nothing left to add.
    if ((await gaps.count()) > 0) {
      await expect(gaps.first()).toContainText(/passing|failing|case/i);
    }
  });

  test('publishing names the edition, advances the version and leaves no blockers', async ({
    page,
  }) => {
    await openTemplate(page, 'feedback_survey');
    await openSection(page, 'Publish');
    await expect(page.locator('[data-publish]')).toHaveAttribute('data-publish', 'not-ready');

    // Close the template's own evidence gaps first: the page is publishable before the edit.
    await addAllSuggestedCases(page).click();
    await expect(page.locator('[data-publish]')).toHaveAttribute('data-publish', 'ready');

    // A behaviour change: one required check. The gate says the edition must advance.
    await addRequireRule(page, 'f_comment');
    await openSection(page, 'Publish');
    await expect(page.locator('[data-advance-edition]')).toBeVisible();
    await addAllSuggestedCases(page).click();
    await advanceEdition(page);

    await expect(page.locator('[data-publish]')).toHaveAttribute('data-publish', 'ready');
    await expect(page.locator('[data-readiness][data-blocking-count]')).toHaveAttribute(
      'data-blocking-count',
      '0',
    );
    await expect(page.locator('[data-studio-header]')).toContainText(/VERSION 2/i);

    // Publishing names the edition it published, and the live draft still builds.
    await publishForm(page);
    await expectPublished(page, 2);
    await openPreview(page);
    await expect(page.locator('[data-studio-preview]')).toHaveAttribute(
      'data-studio-preview',
      'strict',
    );
    await expect(page.locator('[data-preview-binding]').first()).toBeVisible();
  });

  test('undo and redo restore a structural edit', async ({ page }) => {
    await openTemplate(page, 'time_window_booking');
    const undo = historyControl(page, 'Undo');
    const redo = historyControl(page, 'Redo');
    await expect(undo).toBeDisabled();
    await expect(redo).toBeDisabled();

    const added = await addBlock(page, 'long_text', 'Approval note');
    const row = page.locator(`[data-question-row="${added}"]`);
    await expect(row).toBeVisible();

    await selectField(page, added);
    await fillInspector(page, 'Question', 'Approval reference');
    await expect(row).toContainText('Approval reference');

    // Three states: the rename, the field's own first text, and the declaration itself.
    await undo.click();
    await expect(row).toContainText('Approval note');
    await undo.click();
    await expect(row).toContainText('Long text');
    await undo.click();
    await expect(row).toHaveCount(0);
    await expect(undo).toBeDisabled();

    await redo.click();
    await expect(page.locator(`[data-question-row="${added}"]`)).toBeVisible();
    await redo.click();
    await expect(page.locator(`[data-question-row="${added}"]`)).toContainText('Approval note');
    await redo.click();
    await expect(page.locator(`[data-question-row="${added}"]`)).toContainText(
      'Approval reference',
    );
    await expect(redo).toBeDisabled();
  });

  test('the whole small form can be built and published without source, JSON or a terminal', async ({
    page,
  }) => {
    const journey = createJourney();

    await journey.step('open a template', () => openTemplate(page, 'intake_request'));
    const added = await journey.step('add a question', () =>
      addBlock(page, 'short_text', 'Site reference'),
    );
    await journey.step('rename a template question', async () => {
      await selectField(page, 'f_requester_name');
      await fillInspector(page, 'Question', 'Your name');
    });
    await journey.step('make the new question required', () => addRequireRule(page, added));
    await journey.step('close the gate with the suggested cases', async () => {
      await openSection(page, 'Publish');
      await addAllSuggestedCases(page).click();
    });
    await journey.step('advance the edition', () => advanceEdition(page));
    await journey.step('publish', () => publishForm(page));
    await journey.step('confirm the published edition', () => expectPublished(page, 2));

    expectWithinBudget(journey, ADMIN_STEP_BUDGET, 'the administrator');
    await expect(page.locator('[data-studio-header]')).toContainText(/VERSION 2/i);
    await expectNoSourceOrJson(page);
  });
});
