import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';

/**
 * The homeowner's and contractor's moves over the served demo.
 *
 * The demo's public surface is read from the DOM it paints: the gallery's cards, the workspace's
 * bindings, the action bar and the receipt. The session chrome moved into the app bar's `Menu`
 * and `Settings` disclosures; these helpers open them in the order a thumb does, rather than
 * reaching through the bar's internal state.
 */

/** The gallery, and its fixture cards. */
export async function openGallery(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('[data-fixture-card]').first()).toBeVisible();
}

/** One fixture, opened from the address the gallery itself writes. */
export async function openFixture(page: Page, name: string): Promise<void> {
  await page.goto(`/?fixture=${name}`);
  await expect(page.locator('[data-render-tree]')).toBeVisible();
}

/** Opens the session controls: `Menu` on a phone, then the app bar's `Settings` disclosure. */
export async function openSessionSettings(page: Page): Promise<void> {
  const menu = page.locator('summary[aria-label="Menu"]');
  if (await menu.isVisible().catch(() => false)) {
    await menu.click();
  }
  const settings = page.locator('.app-bar__settings').first();
  if ((await settings.getAttribute('open')) === null) {
    await settings.locator('summary').first().click();
  }
  await expect(page.locator('nav[aria-labelledby="locale-label"]')).toBeVisible();
}

/** The one submit control the current viewport offers. */
export function submitControl(page: Page): Locator {
  return page.locator('[data-wizard-submit]').first();
}

/** The announced list of reasons, above the form, when the product has one to paint. */
export function errorSummary(page: Page): Locator {
  return page.locator('[data-error-summary]');
}

/** The compact verdict chip the reader sees; its live parent is what announces the count. */
export function statusChip(page: Page): Locator {
  return page.locator('[data-status-chip]');
}

/** One field's wrapper, by the binding the artifact declares. */
export function binding(page: Page, fieldId: string): Locator {
  return page.locator(`[data-binding="${fieldId}"]`).first();
}

/** The input, textarea or select a binding painted. */
export function fieldControl(page: Page, fieldId: string, selector = 'input'): Locator {
  return binding(page, fieldId).locator(selector).first();
}

/** The label the form paints for one binding. */
export function fieldLabel(page: Page, fieldId: string): Locator {
  return binding(page, fieldId).locator('label').first();
}

/** The receipt a sealed or deferred record leaves behind. */
export function receipt(page: Page): Locator {
  return page.locator('[data-receipt]').first();
}

/**
 * Signs with a typed name, through the host's own capture dialog.
 *
 * The sign button opens a modal; the seed's signature is a picture in the fixture, not a capture
 * this process issued, so the server will not accept it. The ceremony is therefore real: choose
 * the typed mode, write a name, and use the signature. The dialog closes only after the capture
 * is stored, which is the state the helper waits on.
 */
export async function signWithTypedName(page: Page, name = 'Amara Okafor'): Promise<void> {
  await binding(page, 'f_signature').getByRole('button', { name: /^Sign/ }).click();
  const dialog = page.locator('[data-capture-dialog="signature"]');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Type your name', { exact: true }).check();
  const typed = dialog.locator('input[type="text"]').first();
  await typed.fill(name);
  await dialog.getByRole('button', { name: 'Use this signature', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(binding(page, 'f_signature').getByRole('button', { name: /^Sign/ })).toBeEnabled();
  await expect(binding(page, 'f_signature')).toContainText(/Signed/i);
}

/**
 * Signs with the keyboard only: the dialog's mode is a native radio group, the name is typed,
 * and the confirm is reached with Tab. The focus starts on the group's first radio because the
 * browser moved it there when the modal opened.
 */
export async function signByKeyboard(page: Page, name = 'Amara Okafor'): Promise<void> {
  const dialog = page.locator('[data-capture-dialog="signature"]');
  await expect(dialog).toBeVisible();
  // The first radio is "Draw with your mouse or finger"; the second is "Type your name".
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Tab');
  await page.keyboard.type(name);
  await page.keyboard.press('Tab'); // Undo
  await page.keyboard.press('Tab'); // Clear
  await page.keyboard.press('Tab'); // Use this signature
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(binding(page, 'f_signature').getByRole('button', { name: /^Sign/ })).toBeEnabled();
  await expect(binding(page, 'f_signature')).toContainText(/Signed/i);
}

/** The notice that says whether a draft was saved or reopened. */
export function draftNotice(page: Page): Locator {
  return page.locator('[data-draft]').first();
}

/**
 * Switches the form to one declared locale, through the host's own Settings disclosure.
 *
 * The disclosure is opened in the order a thumb opens it: `Menu` on a phone, then `Settings`.
 * The language buttons are the artifact's declared locales, so the helper names the tag rather
 * than a position.
 */
export async function switchLocale(page: Page, tag: string): Promise<void> {
  await openSessionSettings(page);
  await page
    .locator('nav[aria-labelledby="locale-label"]')
    .getByRole('button', { name: tag, exact: true })
    .click();
}

/**
 * Answers the live count the product announces, not just the count painted somewhere.
 *
 * The chip is the compact verdict; its parent is the polite status region. A reader who cannot
 * see the chip is told the same number by that region, which is why the assertion is on both.
 */
export async function expectAnnouncedIssueCount(page: Page, count: number): Promise<void> {
  const chip = statusChip(page);
  await expect(chip).toContainText(new RegExp(`\\b${String(count)} (issue|issues)\\b`, 'i'));
  const live = chip.locator('xpath=..');
  await expect(live).toHaveAttribute('role', 'status');
  await expect(live).toHaveAttribute('aria-live', 'polite');
}

/**
 * Moves the keyboard to the control matching a CSS selector, by pressing Tab only.
 *
 * The loop is bounded by a count, never by a delay: a control in the tab order is reached on the
 * press that focuses it, and one that is not fails with the selector named.
 */
export async function tabToSelector(page: Page, selector: string, limit = 120): Promise<void> {
  for (let press = 0; press < limit; press += 1) {
    await page.keyboard.press('Tab');
    const reached = await page.evaluate(
      (target) => document.activeElement?.matches(target) ?? false,
      selector,
    );
    if (reached) return;
  }
  throw new Error(`Tab did not reach ${selector} in ${String(limit)} presses`);
}

/** Moves the keyboard to the first control whose accessible text contains a phrase. */
export async function tabToText(page: Page, phrase: string, limit = 120): Promise<void> {
  for (let press = 0; press < limit; press += 1) {
    await page.keyboard.press('Tab');
    const reached = await page.evaluate((needle) => {
      const active = document.activeElement;
      if (active === null || active === document.body || active === document.documentElement) {
        return false;
      }
      return (active.textContent ?? '').includes(needle);
    }, phrase);
    if (reached) return;
  }
  throw new Error(`Tab did not reach a control named ${JSON.stringify(phrase)}`);
}

/**
 * Reaches a wizard checkpoint the way the bar permits: a completed step is a button that goes
 * back, and a step ahead is reached by pressing Next. The loop is bounded by the authored steps,
 * so a blocked page names the reason instead of spinning.
 */
export async function openStep(page: Page, title: string): Promise<void> {
  const target = page.locator('[data-stepper-step]').filter({ hasText: title }).first();
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const state = await target.getAttribute('data-step-state');
    if (state === 'current') return;
    if (state === 'complete') {
      await target.click();
      return;
    }
    const next = page.locator('[data-wizard-next]');
    if ((await next.count()) === 0) break;
    await next.click();
  }
  await expect(target, `the wizard could not reach ${title}`).toHaveAttribute(
    'data-step-state',
    'current',
  );
}

/** The action bar that keeps the verdict and the submit action within thumb reach. */
export function actionBar(page: Page): Locator {
  return page.locator('[data-action-bar]').first();
}

/** The first field the form paints, in the order the document places it. */
export function firstBinding(page: Page): Locator {
  return page.locator('[data-binding]').first();
}

/** The document never scrolls sideways. */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
  }));
  expect(
    metrics.scrollWidth,
    `the document is ${String(metrics.scrollWidth)}px wide in a ${String(metrics.viewport)}px viewport`,
  ).toBeLessThanOrEqual(metrics.viewport + 1);
}

/**
 * The hash a sealed or offline report states, as 64 lower-case hex characters.
 *
 * The digest lives behind the proof disclosure now, so it is read with `textContent` rather
 * than `innerText`: the value is in the document, and a closed disclosure is not a reason for
 * the host's own assertion to lose it.
 */
export async function receiptHash(page: Page): Promise<string> {
  const hash = (await page.locator('[data-receipt-hash]').textContent())?.trim() ?? '';
  expect(hash).toMatch(/^[0-9a-f]{64}$/);
  return hash;
}
