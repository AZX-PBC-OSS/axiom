import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * The shared moves a served journey makes.
 *
 * They are locators and waits, not assertions: each journey states its own claims so that
 * deleting one journey removes a named proof rather than shrinking this file.
 */
export async function openFixture(page: Page, name: string, principal?: string): Promise<void> {
  const query = principal === undefined ? '' : `?principal=${principal}`;
  await page.goto(`/${query}`);
  // The landing page is the only fixture menu: its primary action carries the directory name.
  await page.locator(`[data-fixture-open="${name}"]`).click();
  // The served record is fetched after the artifact is admitted; the form appears when it lands.
  await expect(page.locator('[data-render-tree]')).toBeVisible();
}

/**
 * Opens a standalone fixture page by URL, then waits for the renderer to paint.
 *
 * The fixtures that are not product screens are mounted straight from `main.tsx`'s `?fixture=`
 * switch and are absent from the landing menu `openFixture` clicks, so the URL is the only way in.
 */
export async function openStandaloneFixture(page: Page, name: string): Promise<void> {
  await page.goto(`/?fixture=${encodeURIComponent(name)}`);
  await expect(page.locator('[data-render-tree]')).toBeVisible();
}

/**
 * Establishes the server-issued demo session for one principal.
 *
 * A record request carries no principal: the server decides who is asking from the signed
 * cookie this endpoint sets. A raw API assertion therefore states its identity here, exactly as
 * the page does, instead of naming a principal in the URL.
 */
export async function actAs(page: Page, principal: string): Promise<void> {
  const response = await page.request.post('/api/session', { data: { principal } });
  if (!response.ok()) {
    throw new Error(`the demo session for ${principal} was refused (${String(response.status())})`);
  }
}

/** Opens one fixture's tab without leaving the workspace (the browser may have reloaded it). */
export async function enterFixture(page: Page, name: string): Promise<void> {
  const tree = page.locator('[data-render-tree]');
  const card = page.locator(`[data-fixture-open="${name}"]`);
  // Wait until either the restored workspace renders or the landing gallery appears; checking
  // count() immediately after reload races against async artifact/record loading.
  await expect(tree.or(card)).toBeVisible();
  if (await card.isVisible()) {
    await card.click();
    await expect(tree).toBeVisible();
  }
}

/** Opens the workspace settings disclosure so a journey can use the demo controls. */
export async function openSettings(page: Page): Promise<void> {
  const overflow = page.locator('.app-bar__overflow');
  if ((await overflow.count()) > 0 && (await overflow.getAttribute('open')) === null) {
    await overflow.locator('summary').first().click();
  }
  const details = page.locator('.app-bar__settings');
  if ((await details.count()) === 0) return;
  if ((await details.getAttribute('open')) === null) {
    await details.locator('summary').first().click();
  }
}

/** The control wrapper for one field. */
export function control(page: Page, fieldId: string): ReturnType<Page['locator']> {
  return page.locator(`[data-binding="${fieldId}"]`);
}

/** The input, select, textarea or output one binding painted. */
export async function entry(page: Page, fieldId: string, selector = 'input'): Promise<void> {
  await expect(control(page, fieldId).locator(selector)).toBeVisible();
}

export function input(page: Page, fieldId: string): ReturnType<Page['locator']> {
  return control(page, fieldId).locator('input');
}

export function select(page: Page, fieldId: string): ReturnType<Page['locator']> {
  return control(page, fieldId).locator('select');
}

/** The read-only text one computed binding shows. */
export function readout(page: Page, fieldId: string): ReturnType<Page['locator']> {
  return page.locator(`[data-readonly="${fieldId}"]`);
}

/**
 * Reaches one checkpoint, however the bar permits it.
 *
 * A completed page is a button that goes back; a page ahead is reached by pressing Next, because
 * the bar deliberately offers no forward jump. The loop is bounded by the authored steps so a
 * blocked page names the reason instead of spinning.
 */
export async function goToStep(page: Page, title: string): Promise<void> {
  const target = page.locator('[data-stepper-step]').filter({ hasText: title }).first();
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if ((await target.count()) === 0) break;
    const state = await target.getAttribute('data-step-state');
    if (state === 'current') return;
    if (state === 'complete') {
      await target.click();
      return;
    }
    const next = page.locator('[data-wizard-next]');
    if ((await next.count()) === 0) break;
    if ((await next.getAttribute('data-step-can-advance')) === 'false') {
      throw new Error(`the wizard cannot leave its page to reach ${title}`);
    }
    await next.click();
  }
  throw new Error(`the wizard could not reach ${title}`);
}

/** Walks the visible checkpoints to the last page, which offers Submit instead of Next. */
export async function goToLastStep(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const next = page.locator('[data-wizard-next]');
    if ((await next.count()) === 0) return;
    if ((await next.getAttribute('data-step-can-advance')) === 'false') {
      throw new Error('the wizard cannot leave its page to reach the last step');
    }
    await next.click();
  }
  throw new Error('the wizard could not reach the last step');
}

export async function submit(page: Page): Promise<void> {
  await submitControl(page).click();
}

/** The visible submit control, so a journey can state whether it is offered. */
export function submitControl(page: Page): ReturnType<Page['locator']> {
  return page
    .locator(
      '[data-submit-control]:visible, [data-wizard-submit]:visible, [data-fixture-submit]:visible',
    )
    .first();
}

/** The readiness panel: the verdict, the blockers and every open check. */
export function readiness(page: Page): ReturnType<Page['locator']> {
  return page.locator('[data-readiness]').first();
}

/** Keeps the page's current record and waits for the host to state it was stored. */
export async function saveDraft(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.locator('[data-draft="saved"]')).toBeVisible();
}

/**
 * Completes the host's signature capture panel and dismisses it.
 *
 * Signing is a modal ceremony: the panel opens over the form, and a footer control cannot be
 * pressed until it closes. A typed name is used because it produces the same PNG the drawn pad
 * does — the panel renders it into the same canvas — without depending on pointer geometry.
 *
 * Returns once the panel is gone, which is when the host holds the stored image. A journey that
 * asserts the *bind* too (the control saying "Signed") uses `sign`; one that interleaves a
 * record edit with the signer call uses this, because the bind is what such a journey is
 * testing the outcome of.
 */
export async function captureSignature(page: Page, fieldId = 'f_signature'): Promise<void> {
  await control(page, fieldId)
    .getByRole('button', { name: /^Sign /u })
    .click();
  const dialog = page.locator('dialog[data-capture-dialog="signature"]');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: 'Type your name' }).check();
  await dialog.getByLabel('Type your full name').fill('Ada Lovelace');
  await dialog.getByRole('button', { name: 'Use this signature' }).click();
  await expect(dialog).toHaveCount(0);
}

/**
 * Signs one field through the capture panel and waits for the new signature to be committed.
 *
 * The panel closes once the image is stored, before the signer request runs and before the
 * signature is written into the record. A seeded record already paints "Signed", so waiting on
 * that text alone would let a submission race the pending capture. The renderer keeps the Sign
 * trigger disabled and busy until the signer request and the record write settle, so waiting for
 * the trigger to become enabled and checking for a refusal proves the new signature landed.
 */
export async function sign(page: Page, fieldId = 'f_signature'): Promise<void> {
  await captureSignature(page, fieldId);
  const binding = control(page, fieldId);
  const trigger = binding.getByRole('button', { name: /^Sign /u });
  await expect(trigger).toBeEnabled();
  await expect(trigger).not.toHaveAttribute('aria-busy', 'true');
  await expect(binding.getByRole('alert')).toHaveCount(0);
  await expect(binding).toContainText('Signed');
}

/** The identities of every row one repeating record paints, in order. */
export async function rowKeys(page: Page, fieldId: string): Promise<readonly string[]> {
  return page
    .locator(`[data-records="${fieldId}"] [data-row]`)
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-row') ?? ''));
}

export async function report(page: Page): Promise<Record<string, unknown>> {
  const text = await page.getByTestId('report').textContent();
  if (text === null) throw new Error('the report was not painted');
  return JSON.parse(text) as Record<string, unknown>;
}

/** The server's option-request ledger, which counts loads per source. */
export async function optionCounts(page: Page): Promise<Readonly<Record<string, number>>> {
  const response = await page.request.get('/api/ledger');
  const body = (await response.json()) as { options?: Readonly<Record<string, number>> };
  return body.options ?? {};
}

/**
 * The committed values emitted by the controls fixture's hidden `<output data-committed-field>`
 * nodes, retaining literal `null` so cleared fields are distinguished from absent readouts.
 */
export async function committedValues(page: Page): Promise<Record<string, unknown>> {
  return page.locator('[data-committed-field]').evaluateAll((nodes) => {
    const out: Record<string, unknown> = {};
    for (const node of nodes) {
      const id = node.getAttribute('data-committed-field');
      if (id === null) continue;
      out[id] = JSON.parse(node.textContent ?? 'null') as unknown;
    }
    return out;
  });
}
