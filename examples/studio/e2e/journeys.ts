import { expect } from '@playwright/test';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { ruleTemplateMessageRequirement } from '@azx-pbc/axiom-form-builder';
import type { RuleTemplateId } from '@azx-pbc/axiom-form-builder';

/**
 * The shared moves a studio journey makes, against the host as it is now: the package's palette,
 * canvas and inspector, the host's rules and translation sections, and the preview.
 *
 * These are locators and clicks, not claims: each journey states its own assertions, so deleting a
 * journey removes a named proof rather than shrinking this file. Every wait is on state the
 * application paints — a `data-*` attribute or a settled sentence — never on a clock.
 */

/** One fixture, by the words its button carries in the studio's English catalogue. */
export type FixtureName = string;

/** The stable identity behind each fixture's catalogue label, old spelling and new. */
const FIXTURE_ID: Readonly<Record<string, string>> = {
  'Time-Window Booking': 'time_window_booking',
  'Time-window booking': 'time_window_booking',
  'Multi-Column Request': 'multi_column_request',
  'Multi-column request': 'multi_column_request',
  'Offline Multi-Section Assessment': 'offline_assessment',
  'Offline assessment': 'offline_assessment',
  'Multi-Locale Feedback Survey': 'multi_locale_feedback',
  'Feedback survey (4 languages)': 'multi_locale_feedback',
  'Regional Rate Lookup': 'lookup_rates',
  'Regional rate lookup': 'lookup_rates',
};

/** Opens the studio and one fixture, and waits for the first open to be a form, not a wall. */
export async function openFixture(page: Page, name: FixtureName): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Admin Studio' })).toBeVisible();
  const id = FIXTURE_ID[name];
  if (id === undefined) throw new Error(`unknown fixture name: ${name}`);
  await page.locator(`[data-fixture="${id}"]`).click();
  // The pages are kept mounted behind the active tab, so the live preview and the translator
  // work are attached from the first open even while Questions is the tab on screen.
  await expect(page.locator('[data-studio-preview="live"]')).toBeAttached();
  await expect(page.locator('[data-outstanding]')).toBeAttached();
}

/**
 * Opens one fixture on the Source tab in two separate pages of the same browser context.
 *
 * Both pages navigate to the gallery and settle there before either selects the fixture:
 * 1. `openSurface` writes `LAST_OPENED_KEY` synchronously and `useDraftAutosave` writes the
 *    payload after `DRAFT_AUTOSAVE_DELAY_MS` (400 ms); if `second.goto('/')` runs after that
 *    400 ms save lands, `readBoot` auto-restores straight into the workspace instead of showing
 *    the templates gallery where `[data-fixture=...]` lives.
 * 2. Both tabs must open the fixture before either tab edits, so both derive their edits from
 *    the fixture's original text rather than `second` restoring an already-edited payload.
 */
export async function openFixtureSourceInTwoTabs(
  context: BrowserContext,
  fixtureId: string,
): Promise<{ readonly first: Page; readonly second: Page }> {
  const selector = `[data-fixture="${fixtureId}"]`;
  const first = await context.newPage();
  await first.goto('/');
  await expect(first.locator(selector)).toBeVisible();

  const second = await context.newPage();
  await second.goto('/');
  await expect(second.locator(selector)).toBeVisible();

  await first.locator(selector).click();
  await pageTab(first, 'Source').click();

  await second.locator(selector).click();
  await pageTab(second, 'Source').click();

  return { first, second };
}

/**
 * One block from the tray, added and named in the rail the new row opens.
 *
 * The tray adds a declaration in one click; the author's name for it is the rail's Question row
 * (or a container's Name row). The answers are keyed by the row's label, so a journey states the
 * name it types rather than the sequence of keystrokes that reaches the field.
 */
export async function addBlock(
  page: Page,
  block: RegExp,
  answers: Readonly<Record<string, string>> = {},
): Promise<void> {
  // The palette lives on the Questions page. A journey may be on Tests or Publish after its
  // previous step (the publish action is in the header), so the tab is stated rather than assumed.
  await pageTab(page, 'Questions').click();
  await page.getByRole('button', { name: block }).click();
  const rail = page.locator('[data-region="rail"]');
  const fields = Object.entries(answers);
  for (const [label, value] of fields) {
    // One of a row's interchangeable names, whichever the rail actually mounts: a question's row
    // says Question, a container's says Name, and the author's intent is the same either way.
    const alternatives =
      label === 'Label'
        ? [/^Question/u, /^Name$/u]
        : label === 'Title'
          ? [/^Name$/u, /^Title$/u]
          : [new RegExp(label, 'u')];
    let input: Locator | undefined;
    for (const alternative of alternatives) {
      const candidate = rail.getByRole('textbox', { name: alternative });
      if ((await candidate.count()) > 0) {
        input = candidate;
        break;
      }
    }
    if (input === undefined) {
      throw new Error(`the rail names no ${label} row for ${value}`);
    }
    await input.fill(value);
    await input.press('Enter');
  }
}

/** One question row on the canvas, by the label an author reads. */
export function card(page: Page, label: string): Locator {
  return page.locator('[data-question-row]').filter({ hasText: label }).first();
}

/** Selects a row and the rail pane that edits it. */
export async function inspect(
  page: Page,
  label: string,
  pane: 'Field' | 'Translations' | 'Validation' = 'Field',
): Promise<void> {
  await card(page, label).locator('.studio-row__label').click();
  const rail = page.locator('[data-region="rail"]');
  const tab =
    pane === 'Field' ? /^Field$/u : pane === 'Translations' ? /^Translations$/u : /^Checks$/u;
  await rail.getByRole('tab', { name: tab }).click();
}

/** The rules section's new-rule panel. */
export function newRule(page: Page): Locator {
  return page.locator('[data-new-rule]');
}

/** The package's rule builder inside that panel, where the template's own fields live. */
export function ruleBuilder(page: Page): Locator {
  return page.locator('[data-rule-builder]');
}

/**
 * Picks a rule template and, when the template raises a message, writes it.
 *
 * A template whose message requirement is `none` renders no message field, so a caller with
 * nothing to say about its message omits the argument instead of reaching for a control the
 * builder does not mount.
 */
export async function addTemplateRule(
  page: Page,
  template: RuleTemplateId,
  message?: string,
): Promise<void> {
  await pageTab(page, 'Checks').click();
  await page.locator('#new-rule-template').selectOption(template);
  if (message === undefined) return;
  if (ruleTemplateMessageRequirement(template) === 'none') {
    throw new Error(`the ${template} template raises no message, so there is nothing to write`);
  }
  await page.locator('#new-rule-message').fill(message);
}

/** One tab of the editor's own strip, never the rail's nested panes. */
export function pageTab(page: Page, name: string): Locator {
  return page.locator('.studio-tabs > .ui-tabs-list').getByRole('tab', { name, exact: true });
}

/**
 * Switches the page's own language, and the preview with it, to one the draft declares.
 *
 * The preview's language bar is the one control the application offers for this, and its name is
 * written in the page's current language, so the helper is a move made from an English page.
 */
export async function speakLocale(page: Page, locale: string): Promise<void> {
  await pageTab(page, 'Preview').click();
  await page
    .getByRole('navigation', { name: 'Language', exact: true })
    .getByRole('button', { name: locale, exact: true })
    .click();
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
}

/** One history control, by its label. */
export function historyButton(page: Page, name: 'Undo' | 'Redo'): Locator {
  return page.getByRole('button', { name, exact: true });
}

/** The preview's control for one field. */
export function binding(page: Page, fieldId: string): Locator {
  return page.locator(`[data-preview-binding="${fieldId}"]`);
}

/** Restricts one page to one capability through the host's control. */
export async function restrictPage(
  page: Page,
  capability: string,
  pageLabel?: string,
): Promise<void> {
  await pageTab(page, 'Checks').click();
  const section = page.locator('#capability-section');
  await expect(section.locator('option')).not.toHaveCount(0);
  if (pageLabel !== undefined) {
    await section.selectOption({ label: pageLabel });
    // The host keeps the chosen page in state; wait for the select to paint that choice before
    // asking the host to write the rule, or the click reads the previous page.
    await expect(section.locator('option:checked')).toHaveText(pageLabel);
  }
  await page.locator('#capability-id').fill(capability);
  await page.getByRole('button', { name: /^(Restrict the page|Apply the permission)$/u }).click();
}

/** Captures the record the preview holds as one piece of publish evidence. */
export async function captureRecord(page: Page): Promise<void> {
  await pageTab(page, 'Tests').click();
  await page.getByRole('button', { name: 'Save these answers as a test', exact: true }).click();
  await expect(page.locator('[data-run-note]')).not.toHaveText('');
}

/** Undo, and wait for the history to settle. */
export async function undo(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
}

/** Redo, and wait for the history to settle. */
export async function redo(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
}

/** Replaces the source editor's text, on the tab that holds it. */
export async function writeSource(page: Page, text: string): Promise<void> {
  await pageTab(page, 'Source').click();
  await page.locator('#source-text').fill(text);
}

/**
 * The file the source editor's Download action saves: the name the browser suggests and every
 * byte in it.
 *
 * A code editor renders only the lines on screen, so the browser's DOM is not the document; the
 * download is the author-facing path that hands over every byte.
 */
export async function downloadSource(
  page: Page,
): Promise<{ readonly fileName: string; readonly text: string }> {
  await pageTab(page, 'Source').click();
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
  return { fileName: download.suggestedFilename(), text: Buffer.concat(chunks).toString('utf8') };
}

/** The whole text the source editor holds, read through the file its Download action saves. */
export async function sourceText(page: Page): Promise<string> {
  return (await downloadSource(page)).text;
}
