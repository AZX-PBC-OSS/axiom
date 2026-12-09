import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

/**
 * The administrator's moves over the Admin Studio.
 *
 * Every helper waits on state the studio already paints — a tray tile, a canvas row, a page tab, a
 * change row — and never on a clock. The studio's own words are its copy; the hooks below are the
 * structural `data-*` markers the rebuilt shell carries:
 *
 *  - the 200px tray, one `[data-tray-item="…"]` tile per question shape, which adds the question
 *    in one click and selects it (there is no second sheet to fill and no commit verb) — except
 *    the table tile, whose columns are the author's and which opens a sheet; and
 *  - the canvas, one `[data-canvas-row]` per thing, a question row carrying its field id;
 *  - the rail, mounted only while a row is selected, with Field / Translations / Checks tabs and
 *    one `.ui-field` per labelled control;
 *  - the page tabs — Questions · Checks · Translations · Tests · Preview · Source · Publish — which
 *    are tabs and not panes: every panel stays mounted (so its state survives a switch) but only
 *    the active one is visible. A hidden panel's text is readable; its controls are not clickable.
 */

/**
 * One tray tile.
 *
 * The ids are the editor's own (`examples/studio/src/editor/tray-items.ts`); a tile names an
 * author's intent, not a primitive. The `table` tile is the one tile that asks for its columns
 * before it adds, because a table's columns are the author's rather than the tray's.
 */
export type TrayItemId =
  | 'short_text'
  | 'long_text'
  | 'number'
  | 'whole_number'
  | 'percentage'
  | 'money'
  | 'yes_no'
  | 'date'
  | 'date_time'
  | 'time_window'
  | 'rating'
  | 'single_choice'
  | 'multiple_choice'
  | 'photo'
  | 'photos'
  | 'list_text'
  | 'table'
  | 'section'
  | 'group'
  | 'page';

/** One column the table sheet is asked for. */
export interface TableColumnInput {
  readonly name: string;
  readonly type: 'text' | 'number' | 'money' | 'date' | 'boolean';
}

/** A table the tray added: its field id and the column ids the store minted. */
export interface AddedTable {
  readonly fieldId: string;
  readonly columnIds: readonly string[];
}

/** The tab strip's own list, not the rail's nested one: the rail renders inside the active panel. */
const PAGE_TABS = '.studio-tabs > .ui-tabs-list';

/** The rail, mounted only while a row is selected. */
const RAIL = '[data-region="rail"]';

/** The first-open gallery. */
export async function openStudio(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('[data-gallery]')).toBeVisible();
  await expect(page.locator('[data-template]').first()).toBeVisible();
}

/** One gallery template, opened in the editor. */
export async function openTemplate(page: Page, id: string): Promise<void> {
  await openStudio(page);
  await page.locator(`[data-template="${id}"]`).click();
  await expect(page.locator('[data-studio-header]')).toBeVisible();
  await expect(page.locator('[data-canvas-row]').first()).toBeVisible();
}

/** One masthead fixture, which the studio keeps beside the gallery templates. */
export async function openFixture(page: Page, id: string): Promise<void> {
  await openStudio(page);
  await page.locator(`[data-fixture="${id}"]`).click();
  await expect(page.locator('[data-studio-header]')).toBeVisible();
  await expect(page.locator('[data-canvas-row]').first()).toBeVisible();
}

/** Every question row's field id, in canvas order. */
async function questionRowIds(page: Page): Promise<readonly string[]> {
  const ids = await page
    .locator('[data-question-row]')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-question-row')));
  return ids.filter((id): id is string => id !== null);
}

/**
 * Adds one question from the tray, then names it.
 *
 * The tray composes the whole declaration in one click, so the sheet the old palette opened is
 * gone: the tile's own label is the first draft of the question's text, and the rail — which the
 * add opens on that new row — is where the author writes the real one. The field id is minted from
 * the tile's label and does not follow a later rename, so it is read from the canvas and returned
 * rather than guessed from the words the test typed.
 */
export async function addBlock(page: Page, item: TrayItemId, label: string): Promise<string> {
  const before = await questionRowIds(page);
  await page.locator(`[data-tray-item="${item}"]`).click();
  await expect(page.locator('[data-question-row]')).toHaveCount(before.length + 1);
  const added = (await questionRowIds(page)).find((id) => !before.includes(id));
  if (added === undefined) {
    throw new Error(`the tray tile ${item} added no question row`);
  }
  await fillInspector(page, 'Question', label);
  return added;
}

/**
 * Adds one table of rows from the tray, through its column sheet.
 *
 * The table tile is the one tile that does not add on the first click, so this drives the sheet:
 * it names the table, sets each column's name and type, and confirms. The rail it opens on the
 * new row is where the columns' minted ids are read, because the field ids are the store's and
 * a later rule has to name them rather than the words typed here.
 */
export async function addTable(
  page: Page,
  name: string,
  columns: readonly TableColumnInput[],
): Promise<AddedTable> {
  const before = await questionRowIds(page);
  await page.locator('[data-tray-item="table"]').click();
  const sheet = page.locator('[data-table-sheet]');
  await expect(sheet).toBeVisible();

  await sheet.getByLabel('Table name', { exact: true }).fill(name);
  const rows = sheet.locator('[data-column-row]');
  while ((await rows.count()) < columns.length) {
    await sheet.getByRole('button', { name: 'Add column', exact: true }).click();
  }
  for (const [index, column] of columns.entries()) {
    const row = rows.nth(index);
    await row.getByLabel(`Column ${String(index + 1)} name`, { exact: true }).fill(column.name);
    await row
      .getByLabel(`Column ${String(index + 1)} type`, { exact: true })
      .selectOption(column.type);
  }
  await page
    .locator('[data-ui="dialog"]')
    .getByRole('button', { name: 'Add table', exact: true })
    .click();

  await expect(page.locator('[data-question-row]')).toHaveCount(before.length + 1);
  const added = (await questionRowIds(page)).find((id) => !before.includes(id));
  if (added === undefined) {
    throw new Error(`the table sheet added no question row for ${name}`);
  }
  const rail = page.locator('[data-region="rail"]');
  await expect(rail.locator(`[data-columns-for="${added}"]`)).toBeVisible();
  const columnIds = await rail
    .locator('[data-column]')
    .evaluateAll((entries) => entries.map((entry) => entry.getAttribute('data-column')));
  return {
    fieldId: added,
    columnIds: columnIds.filter((id): id is string => id !== null),
  };
}

/**
 * Adds one page — a wizard step — and names it.
 *
 * A page is a container, not a question, so no canvas question row appears; the rail opens on the
 * container instead, where its title key is the "Name" row.
 */
export async function addPage(page: Page, title: string): Promise<void> {
  await page.locator('[data-tray-item="page"]').click();
  await fillInspector(page, 'Name', title);
}

/** One labelled rail control, by its visible label. */
function inspectorControl(page: Page, label: string): Locator {
  return page.locator(RAIL).getByLabel(label, { exact: true });
}

/**
 * Writes one rail row and waits for the document to hold it.
 *
 * Every rail text and number row commits on blur or Enter, not on each keystroke, so one sentence
 * is one history step. Pressing Enter blurs; the assertion reads the value back once the store has
 * answered, which is the wait — there is no fixed delay behind it.
 */
export async function fillInspector(page: Page, label: string, value: string): Promise<void> {
  const control = inspectorControl(page, label);
  await expect(control).toBeVisible();
  await control.fill(value);
  await control.press('Enter');
  await expect(control).toHaveValue(value);
}

/** Selects one field on the canvas, which opens the rail's Field pane. */
export async function selectField(page: Page, fieldId: string): Promise<void> {
  await openSection(page, 'Questions');
  await page.locator(`[data-question-row="${fieldId}"] .studio-row__label`).click();
  await expect(page.locator(RAIL)).toBeVisible();
  await expect(page.locator(`${RAIL} .ui-field`).first()).toBeVisible();
}

/** One rail pane, by the tab name the rail paints. */
export async function inspectorTab(
  page: Page,
  name: 'Field' | 'Translations' | 'Checks',
): Promise<void> {
  const tab = page.locator(`${RAIL} .ui-tabs-list`).getByRole('tab', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

/**
 * A change kind the publish page's ledger can state.
 *
 * The ledger compares the draft with the revision the host serves, so it is where "every authoring
 * step is named" is checked. It lives on the Publish page, which is force-mounted but hidden until
 * its tab is activated; the helpers open it rather than reading a hidden panel's markup.
 */
export type ChangeKind =
  | 'fieldAdded'
  | 'fieldRemoved'
  | 'fieldChanged'
  | 'ruleAdded'
  | 'ruleRemoved'
  | 'ruleChanged'
  | 'labelChanged'
  | 'localeAdded'
  | 'localeRemoved'
  | 'versionChanged';

/**
 * Asserts the change ledger names one step.
 *
 * The sentence a row carries is the product's own: `Question added: Site photographs`,
 * `Text changed in 1 language … to “Visit notes”`, `Language added: es`, `Check added`. `subject`
 * is the part of that sentence the step is about — the question's text, the new text, the language
 * tag — not an internal id, because a ledger an administrator cannot read is not a ledger.
 */
export async function expectNamedChange(
  page: Page,
  kind: ChangeKind,
  subject: string,
): Promise<void> {
  await openSection(page, 'Publish');
  const row = page.locator(`[data-change="${kind}"]:visible`).filter({ hasText: subject });
  await expect(row.first(), `the change ledger has no ${kind} naming ${subject}`).toBeVisible();
}

/**
 * Waits until an edit was answered by the ledger or by the active page's refusal.
 *
 * The waiting is on the product's state, not on a clock: a named change row appeared or the store
 * refused the command. `settled`-style announcements are not used for this, because the live
 * region keeps its last sentence and cannot tell a stale edit from a new one.
 */
export async function settleOn(page: Page, kind: ChangeKind): Promise<void> {
  await expect
    .poll(
      async () =>
        (await page.locator(`[data-change="${kind}"]`).count()) +
        (await page.locator('[data-refusal]:visible').count()),
      { timeout: 10_000 },
    )
    .toBeGreaterThan(0);
}

/**
 * Every refusal is a diagnostic row with a way to the place it names.
 *
 * A refusal the author cannot act on — a path with no field or section behind it — is the wall
 * this persona exists to catch, so the assertion is per refusal, not a count. Only the active
 * page's refusal is asserted: each page carries its own notice, and the hidden ones are out of the
 * accessibility tree.
 */
export async function expectRefusalsHaveJumps(page: Page): Promise<void> {
  const refusals = page.locator('[data-refusal]:visible');
  const count = await refusals.count();
  for (let index = 0; index < count; index += 1) {
    const refusal = refusals.nth(index);
    await expect(
      refusal.getByRole('button', { name: /Go to|Jump/ }),
      `refusal ${String(index + 1)} has no jump: ${await refusal.innerText()}`,
    ).toBeVisible();
  }
}

/** One page tab, activated by its label, asserted selected. */
export async function openSection(page: Page, name: string): Promise<void> {
  const tab = page.locator(PAGE_TABS).getByRole('tab', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

/** The Preview tab, activated: the renderer paints the draft as a person sees it. */
export async function openPreview(page: Page): Promise<void> {
  await openSection(page, 'Preview');
  await expect(page.locator('[data-studio-preview]')).toBeVisible();
}

/** The preview paints the form the draft declares, not a diagnostics wall. */
export async function expectNoDiagnosticsWall(page: Page): Promise<void> {
  await openPreview(page);
  await expect(page.locator('[data-studio-preview]')).toHaveAttribute(
    'data-studio-preview',
    'live',
  );
  await expect(
    page.locator('[data-studio-preview] [data-diagnostic]'),
    'a template opened on diagnostics instead of its form',
  ).toHaveCount(0);
  await expect(page.locator('[data-preview-binding]').first()).toBeVisible();
}

/** Declares one more language, from the Translations page's own language bar. */
export async function addLocale(page: Page, tag: string): Promise<void> {
  await openSection(page, 'Translations');
  await page.locator('#studio-add-language').fill(tag);
  await page
    .locator('[data-translation-languages]')
    .getByRole('button', { name: 'Add', exact: true })
    .click();
  await expect(page.locator(`[data-language="${tag}"]`)).toBeVisible();
}

/** One outstanding-translation row for a locale, by the English sentence it starts from. */
export function translationRow(page: Page, locale: string, sentence: string): Locator {
  return page
    .locator(`[data-translation-row][data-locale="${locale}"]`)
    .filter({ hasText: sentence });
}

/**
 * The one outstanding count the panel states and the publish gate reads.
 *
 * `data-outstanding-count` is missing plus unaccepted copied rows. It is on the Translations page,
 * which stays mounted while another tab is active, so it can be read from any page — the count,
 * not a sentence, is what a hidden panel can still answer.
 */
export async function outstandingCount(page: Page): Promise<number> {
  const raw = await page.locator('[data-outstanding]').getAttribute('data-outstanding-count');
  const count = Number(raw);
  if (!Number.isSafeInteger(count)) {
    throw new Error(`the Translations panel stated no outstanding count (${String(raw)})`);
  }
  return count;
}

/** Captures the preview's current record as publish evidence, from the Tests page. */
export async function captureRecord(page: Page): Promise<void> {
  await openSection(page, 'Tests');
  await page.getByRole('button', { name: 'Save these answers as a test' }).click();
  await expect(page.locator('[data-run-note]')).toContainText(/Test saved/i);
}

/** Fills one preview binding and waits for the record to hold it. */
export async function fillBinding(page: Page, fieldId: string, value: string): Promise<void> {
  await openPreview(page);
  const input = page.locator(`[data-preview-binding="${fieldId}"] input`);
  await expect(input).toBeVisible();
  await input.fill(value);
  await expect(input).toHaveValue(value);
}

/** The rule builder's commit control, whose verb the studio changes ("Add rule" / "Add check"). */
export function ruleCommit(page: Page): Locator {
  return page.locator('[data-rule-builder] button').last();
}

/** The preview pane: the form the author is trying, not the editor's canvas. */
function previewPane(page: Page): Locator {
  return page.locator('[data-studio-preview]').first();
}

/** One control the preview paints for a field. */
export function previewField(page: Page, fieldId: string): Locator {
  return page.locator(`[data-preview-binding="${fieldId}"]`).first();
}

/** The preview's own statement of how many reasons stand in the way. */
export async function previewProblemCount(page: Page): Promise<number> {
  const text = await page.locator('[data-preview-ready]').innerText();
  const match = /(\d+)\s+(?:problem|problems|blocker|blockers)/i.exec(text);
  return match === null ? 0 : Number(match[1]);
}

/**
 * Adds one required check through the cabinet's visual rule builder.
 *
 * The check is a structural edit, so the ledger names it and the preview folds it into the same
 * issue count as every other rule. The helper waits on the ledger, never on a clock.
 */
export async function addRequireRule(page: Page, fieldId: string): Promise<void> {
  await openSection(page, 'Checks');
  await page.locator('#new-rule-template').selectOption('require');
  const builder = page.locator('[data-rule-builder]');
  await builder.locator('select[id$="-require-field"]').selectOption(fieldId);
  const commit = ruleCommit(page);
  await expect(commit).toBeEnabled();
  await commit.click();
  await settleOn(page, 'ruleAdded');
}

/**
 * Adds one "show this when …" check through the visual builder.
 *
 * `value` is the literal the condition compares with: a boolean is offered as a choice and a
 * number is typed, which is the same distinction the builder itself makes.
 */
export async function addShowHideRule(
  page: Page,
  targetFieldId: string,
  conditionFieldId: string,
  operator: string,
  value: string,
): Promise<void> {
  await openSection(page, 'Checks');
  await page.locator('#new-rule-template').selectOption('show-hide');
  const builder = page.locator('[data-rule-builder]');
  await builder.locator('select[id$="-show-field"]').selectOption(targetFieldId);
  await builder
    .locator('.axb-condition select[id$="-field"]')
    .first()
    .selectOption(conditionFieldId);
  await builder.locator('.axb-condition select[id$="-operator"]').first().selectOption(operator);

  const valueSelect = builder.locator('.axb-condition .axb-operand select').last();
  const offered = await valueSelect.locator(`option[value="${value}"]`).count();
  if (offered > 0) await valueSelect.selectOption(value);
  else await builder.locator('.axb-condition input').first().fill(value);

  const commit = ruleCommit(page);
  await expect(commit).toBeEnabled();
  await commit.click();
  await settleOn(page, 'ruleAdded');
}

/**
 * Removes a question from the canvas through its row menu, as an author would.
 *
 * The store may refuse the removal (a rule still reads the field). The helper waits for either
 * answer — the row leaves or a refusal is painted — so the caller can assert which one happened
 * without a sleep.
 */
export async function removeQuestion(page: Page, label: string): Promise<void> {
  await openSection(page, 'Questions');
  await page.getByRole('button', { name: `Actions for ${label}`, exact: true }).click();
  await page.getByRole('menuitem', { name: 'Remove', exact: true }).click();
  await expect
    .poll(async () => {
      const refusals = await page.locator('[data-refusal]:visible').count();
      const still = await page.locator('[data-question-row]').filter({ hasText: label }).count();
      return refusals > 0 || still === 0;
    })
    .toBe(true);
}

/** Every exact case the builder can write for the publish gate's declared gaps. */
export function addAllSuggestedCases(page: Page): Locator {
  return page.locator('[data-add-all-cases]');
}

/** The evidence repairs the publish page lists, each naming the rule and the branch it needs. */
export function evidenceRepairs(page: Page): Locator {
  return page.locator('[data-evidence-repair]');
}

/** The gate's own list of reasons a draft cannot publish yet. */
export function publishGaps(page: Page): Locator {
  return page.locator('[data-gap]');
}

/** Advances the edition without publishing, the repair the revision gate names. */
export async function advanceEdition(page: Page): Promise<void> {
  await openSection(page, 'Publish');
  const advance = page.locator('[data-advance-edition]');
  await expect(advance).toBeVisible();
  await advance.click();
  await expect(advance).toHaveCount(0);
}

/** Presses the one publish action, after the gate has said it is ready. */
export async function publishForm(page: Page): Promise<void> {
  await openSection(page, 'Publish');
  const action = page.locator('[data-publish-action]');
  await expect(action).toBeEnabled();
  await action.click();
}

/** The published edition the page states, and the zero-blocker receipt beside it. */
export async function expectPublished(page: Page, edition: number): Promise<void> {
  const published = page.locator('[data-published-edition]');
  await expect(published).toBeVisible();
  await expect(published).toHaveAttribute('data-published-edition', String(edition));
  await expect(published).toContainText(new RegExp(`PUBLISHED VERSION ${String(edition)}`, 'i'));
  await expect(page.locator('[data-readiness][data-blocking-count]')).toHaveAttribute(
    'data-blocking-count',
    '0',
  );
}

/** One history control, by its label. */
export function historyControl(page: Page, name: 'Undo' | 'Redo'): Locator {
  return page.getByRole('button', { name, exact: true });
}

/**
 * The preview's own statement of the sample answers behind the view, if it has one.
 *
 * The persona asks to preview with sample answers and to be told which answers produced what is
 * on screen. The locator is deliberately broad: a record summary, an answer list, or a
 * "previewing with" block would all satisfy them. A preview that paints only the controls leaves
 * the answer to the reader's memory.
 */
export function previewAnswerStatement(page: Page): Locator {
  return page.locator(
    '[data-preview-record], [data-preview-answers], [data-preview-summary], [data-answers], [data-previewing-with]',
  );
}

/**
 * The whole document the Source page holds, read through the file its Download action saves.
 *
 * A code editor paints only the lines on screen, so the browser's DOM is not the document: a
 * sentence can sit below the fold and be absent from it. The download is the author-facing path
 * that hands over every byte, and those bytes are the catalogue the compiler reads.
 */
export async function sourceDocument(page: Page): Promise<string> {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download', exact: true }).click(),
  ]);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const raw of stream) {
    // The stream is Playwright's, typed `any`: a chunk is text or bytes, and anything else is a
    // download this harness cannot read as source.
    const chunk: unknown = raw;
    if (typeof chunk === 'string') chunks.push(Buffer.from(chunk, 'utf8'));
    else if (chunk instanceof Uint8Array) chunks.push(Buffer.from(chunk));
    else throw new Error('the downloaded source emitted a chunk that is neither text nor bytes');
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * The build was done without the developer doors.
 *
 * The Source tab is the JSON editor for a document that does not compile, and the scenario
 * import is the one place a suite is pasted as JSON. A person building a company form is not
 * expected to open either, and nothing in this lane's paths needs a terminal. The assertions are
 * about what the product offered: the visual tray, rail, rule builder, translation rows and
 * preview were enough.
 */
export async function expectNoSourceOrJson(page: Page): Promise<void> {
  await expect(page.locator('#source-text')).not.toBeVisible();
  await expect(page.locator('#suite-text')).not.toBeVisible();
  await expect(
    page.locator(PAGE_TABS).getByRole('tab', { name: 'Source', exact: true }),
  ).toHaveAttribute('aria-selected', 'false');
  await expect(page.locator('[data-terminal]')).toHaveCount(0);
}

/**
 * The preview's own wizard step, by the title the artifact gives it.
 *
 * The wizard's own step buttons are the scope: the blocker summary beside them names the fields
 * and pages a reason belongs to in buttons of its own, so an unscoped accessible-name lookup
 * matches an announced reason as readily as a page.
 */
export async function openPreviewStep(page: Page, title: string): Promise<void> {
  await previewPane(page)
    .locator('[data-layout-kind="wizard"]')
    .getByRole('button', { name: title, exact: true })
    .click();
}
