import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { openFixture, report, submit } from './journeys.js';

/**
 * **The receipt is provable, and the confirmation is written for a person.**
 *
 * A sealed report is not a screenshot: the receipt recomputes the hash from the body it shows,
 * downloads the exact bytes, and prints only itself. A body edited after sealing must fail the
 * recomputation, so the reader can tell evidence from a claim.
 *
 * The confirmation is the part a homeowner meets: a sentence about what happened, what it means
 * for them, and the reference they would quote. The machine evidence — the `PASS`/`FAIL` token
 * and the canonical JSON with its field ids — lives behind the proof disclosure.
 */

/** Opens the proof disclosure, the only place the machine verdict and body are painted. */
async function openProof(page: Page): Promise<void> {
  const proof = page.locator('[data-receipt] details').first();
  if ((await proof.getAttribute('open')) === null) {
    await proof.locator('summary').first().click();
  }
}

test.describe('the receipt', () => {
  test('states what happened in plain words and keeps the machine evidence behind the proof', async ({
    page,
  }) => {
    await openFixture(page, 'signup');
    await submit(page);
    const receipt = page.locator('[data-receipt]');
    await expect(receipt).toBeVisible();

    const sealed = await report(page);
    const hash = sealed['reportHash'];
    if (typeof hash !== 'string') throw new Error('the report states no hash');

    // The confirmation a homeowner reads: plain words, when it was recorded, and the short id
    // they would quote. The report digest is not the reference.
    const confirmation = await receipt.locator('[data-receipt-confirmation]').innerText();
    expect(confirmation).toContain('Your form was sent');
    const recordId = await page.locator('[data-receipt-record-id-value]').innerText();
    expect(recordId).not.toBe('');
    expect(recordId).not.toBe(hash);
    expect(confirmation).toContain(recordId);
    expect(confirmation).not.toContain(hash);
    expect(confirmation).toMatch(/\b(?:19|20)\d{2}\b|\b\d{1,2}:\d{2}\b/u);
    // The machine verdict token and the raw JSON stay behind the proof.
    expect(confirmation).not.toMatch(/\b(?:PASS|FAIL|DEFERRED|UNKNOWN)\b/u);
    expect(confirmation).not.toMatch(/\b[fs]_[A-Za-z0-9_]+/u);
    expect(confirmation).not.toContain('"reportHash"');
    expect(confirmation).not.toContain('{');

    // The plain outcome is stated, and it is the report's meaning rather than its token.
    const outcome = page.locator('[data-receipt-outcome]');
    await expect(outcome).toHaveAttribute('data-receipt-outcome', 'accepted');
    await expect(outcome).toHaveText('Your answers have been recorded.');

    // The short id is part of the confirmation; the digest and the body are not painted until
    // the proof is asked for.
    await expect(page.locator('[data-receipt-record-id-value]')).toBeVisible();
    await expect(page.locator('[data-receipt-hash]')).not.toBeVisible();
    await expect(page.locator('[data-receipt-hash]')).toHaveText(hash);
    await expect(page.getByTestId('report')).toBeHidden();

    // The proof is one deliberate disclosure away, and it is complete when opened.
    await openProof(page);
    await expect(page.locator('[data-receipt-hash]')).toBeVisible();
    await expect(page.getByTestId('report')).toBeVisible();
  });

  test('verifies the sealed body and catches a tampered one', async ({ page }) => {
    await openFixture(page, 'signup');
    await submit(page);
    await expect(page.locator('[data-receipt]')).toBeVisible();
    await openProof(page);

    // The untouched body matches the hash the receipt states.
    await page.locator('[data-verify-report]').click();
    await expect(page.locator('[data-verify]')).toHaveAttribute('data-verify', 'match');
    await expect(page.locator('[data-verify]')).toContainText('matches');

    // Edit the painted body without touching the stated hash: the recomputation disagrees.
    await page.evaluate(() => {
      const pre = document.querySelector('[data-testid="report"]');
      if (pre === null || pre.textContent === null) throw new Error('the report was not painted');
      const parsed = JSON.parse(pre.textContent) as Record<string, unknown>;
      parsed['status'] = parsed['status'] === 'FAIL' ? 'PASS' : 'FAIL';
      pre.textContent = JSON.stringify(parsed);
    });
    await page.locator('[data-verify-report]').click();
    await expect(page.locator('[data-verify]')).toHaveAttribute('data-verify', 'mismatch');
    await expect(page.locator('[data-verify]')).toContainText('changed');
  });

  test('downloads the sealed report as JSON named by its hash', async ({ page }) => {
    await openFixture(page, 'signup');
    await submit(page);
    await expect(page.locator('[data-receipt]')).toBeVisible();
    await openProof(page);
    const sealed = await report(page);
    const hash = sealed['reportHash'];
    if (typeof hash !== 'string') throw new Error('the report states no hash');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('[data-download-report]').click(),
    ]);
    expect(download.suggestedFilename()).toBe(`axiom-server-${hash.slice(0, 12)}.json`);
    const saved = await download.path();
    expect(saved).not.toBeNull();
  });

  test('prints the receipt and the report, and nothing else', async ({ page }) => {
    await openFixture(page, 'signup');
    await submit(page);
    await expect(page.locator('[data-receipt]')).toBeVisible();
    await page.emulateMedia({ media: 'print' });

    await expect(page.locator('[data-receipt]')).toBeVisible();
    // The paper carries the proof even when the reader never opened it on screen.
    await expect(page.getByTestId('report')).toBeVisible();
    // The chrome around the receipt is not on the paper, and neither are its actions.
    await expect(page.locator('.workspace__header')).toBeHidden();
    await expect(page.locator('[data-receipt] button').first()).toBeHidden();
  });
});
