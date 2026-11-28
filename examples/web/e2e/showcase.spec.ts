import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { actAs, control, openFixture, openSettings, submit } from './journeys.js';

/**
 * **The landing page and the workspace.**
 *
 * These journeys drive the surfaces an adopter meets before the form: the gallery whose tags
 * come from the compiled artifacts, the tabs that expose the artifact, the principal switch
 * that proves withholding, the locale switch, the offline path and the records the server keeps.
 * Each case states a fact the page cannot fake from a hand-written list.
 */

async function fixtureNames(page: Page): Promise<readonly string[]> {
  const response = await page.request.get('/api/fixtures');
  const body = (await response.json()) as { fixtures?: readonly string[] };
  return body.fixtures ?? [];
}

test.describe('the landing page', () => {
  test('says what Axiom is and lists the forms by the job they do', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Business process forms');

    // The first thirty seconds: a plain sentence and three things to try, above the gallery.
    const start = page.locator('[data-start-here]');
    await expect(start).toBeVisible();
    await expect(start).toContainText('compiles into rules');
    await expect(start.locator('ol li')).toHaveCount(3);
    await expect(start).toContainText('Build a form in Studio');
    await expect(start).toContainText('fail a check');
    await expect(start).toContainText('read the report');

    const names = await fixtureNames(page);
    expect(names.length).toBeGreaterThan(0);
    await expect(page.locator('[data-fixture-card]')).toHaveCount(names.length);

    for (const name of names) {
      const card = page.locator(`[data-fixture-card="${name}"]`);
      await expect(card).toBeVisible();
      await expect(card.locator('[data-card-try]')).not.toBeEmpty();
      const visibleChips = card.locator('.chips[aria-label="Capabilities"] [data-capability]');
      expect(await visibleChips.count()).toBeLessThanOrEqual(3);
      await expect(page.locator(`[data-fixture-open="${name}"]`)).toHaveCount(1);
    }

    // Every job a non-technical reader is looking for is a group on the page.
    for (const job of ['collect', 'assess', 'quote', 'feedback', 'book', 'branch']) {
      await expect(page.locator(`[data-job-group="${job}"]`)).toBeVisible();
      await expect(
        page.locator(`[data-job-group="${job}"] [data-fixture-card]`).first(),
      ).toBeVisible();
    }
  });

  test('every served fixture opens and paints the generic renderer', async ({ page }) => {
    const names = await fixtureNames(page);
    for (const name of names) {
      await page.goto('/');
      await page.locator(`[data-fixture-open="${name}"]`).click();
      await expect(page.locator('[data-render-tree]'), name).toHaveCount(1);
      await expect(page.getByRole('tab', { name: 'Form' }), name).toHaveAttribute(
        'aria-selected',
        'true',
      );
    }
  });
});

test.describe('the workspace tabs', () => {
  test('switch by click and expose the artifact, the rules and the access answer', async ({
    page,
  }) => {
    await openFixture(page, 'signup');

    await page.getByRole('tab', { name: 'Schema' }).click();
    await expect(page.getByRole('tab', { name: 'Schema' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.locator('[data-schema-summary]')).toContainText('s_signup');
    await expect(page.locator('[data-behavior-hash]')).toHaveText(/^[0-9a-f]{64}$/);

    await page.getByRole('tab', { name: 'Rules' }).click();
    await expect(page.locator('[data-rule]').first()).toBeVisible();
    await expect(page.locator('[data-rule-status]').first()).not.toBeEmpty();

    await page.getByRole('tab', { name: 'Validation' }).click();
    await expect(page.locator('[data-live-verdict]')).toHaveAttribute(
      'data-live-verdict',
      'SUBMIT',
    );

    await page.getByRole('tab', { name: 'Access' }).click();
    await expect(page.locator('[data-access-matrix]')).toBeVisible();
    await expect(page.locator('[data-access-projection]')).toBeVisible();
    await expect(page.locator('[data-access-field="f_email"]')).toContainText('yes');

    await page.getByRole('tab', { name: 'Builder' }).click();
    await expect(page.locator('[data-builder-view]')).toContainText(
      'pnpm --dir examples/studio run dev',
    );
    await expect(page.locator('[data-authored-json]')).toContainText('schemaId');
  });

  test('are keyboard operable with arrow keys, Home and End', async ({ page }) => {
    await openFixture(page, 'signup');
    const form = page.getByRole('tab', { name: 'Form' });
    await form.focus();

    const order = [
      'Capabilities',
      'Schema',
      'Rules',
      'Validation',
      'Report',
      'Access',
      'Builder',
      'Records',
    ];
    for (const label of order) {
      await page.keyboard.press('ArrowRight');
      const tab = page.getByRole('tab', { name: label });
      await expect(tab).toBeFocused();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await expect(tab).toHaveAttribute('aria-current', 'page');
    }

    await page.keyboard.press('Home');
    await expect(form).toBeFocused();
    await expect(form).toHaveAttribute('aria-selected', 'true');

    await page.keyboard.press('End');
    await expect(page.getByRole('tab', { name: 'Records' })).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('tab', { name: 'Builder' })).toBeFocused();
  });
});

test.describe('the capability demonstrations', () => {
  test('all six live records produce their stated result', async ({ page }) => {
    await openFixture(page, 'signup');
    await page.getByRole('tab', { name: 'Capabilities' }).click();
    await expect(page.locator('[data-capabilities-view]')).toBeVisible();

    await expect(page.locator('[data-demo-result="money-list"]')).toContainText('$165.50');
    await expect(page.locator('[data-demo-result="rows"]')).toContainText('3 rows');
    await expect(page.locator('[data-demo-result="aggregate"]')).toContainText('$465.00');
    await expect(page.locator('[data-demo-result="iteration"]')).toContainText('1 over two');
    await expect(page.locator('[data-demo-result="branching"]')).toContainText('hidden');
    await expect(page.locator('[data-demo-result="decision-table"]')).toContainText(
      'Regional rate 8%',
    );

    // They are runnable: adding money and changing the region changes the stated result.
    await page.locator('#demo-money-input').fill('10.00');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.locator('[data-demo-result="money-list"]')).toContainText('$175.50');
    await page.locator('#demo-region').selectOption('remote');
    await expect(page.locator('[data-demo-result="decision-table"]')).toContainText(
      'Remote rate 12%',
    );
    await page
      .locator('[data-capability-demo="branching"]')
      .getByLabel('Site access is needed')
      .check();
    await expect(page.locator('[data-demo-result="branching"]')).toContainText('shown');
    await expect(page.locator('[data-demo-branch]')).toBeVisible();
  });
});

test.describe('the rules and the branch', () => {
  test('a rule reads as a sentence with a live status', async ({ page }) => {
    await openFixture(page, 'site-visit');
    await page.getByRole('tab', { name: 'Rules' }).click();

    const total = page.locator('[data-rule="r_total_area_sqm"]');
    await expect(total.locator('[data-rule-sentence]')).toContainText(
      "is calculated as the sum of each measure's quantity",
    );
    await expect(total.locator('[data-rule-status]')).toHaveText('passes');

    const room = page.locator('[data-rule="r_f_room_name_required"]');
    await expect(room.locator('[data-rule-sentence]')).toContainText('Every measure needs a room');
  });

  test('the Validation tab leads with the check summary', async ({ page }) => {
    await openFixture(page, 'site-visit');
    await page.getByRole('tab', { name: 'Validation' }).click();
    await expect(page.locator('[data-check-summary]')).toContainText('checks pass');
    await expect(page.locator('[data-check-summary]')).toContainText('not answered');
  });

  test('the Try it answer changes what the form shows', async ({ page }) => {
    /** Opens one tab of the workspace the reader is already in. */
    const showTab = async (name: string): Promise<void> => {
      await page.getByRole('tab', { name }).click();
    };

    await openFixture(page, 'intake-request');
    await expect(control(page, 'f_access_contact')).toBeVisible();

    // The live branch is a rules surface: it writes the controlling answer through the binding
    // the form paints, so it sits beside the rules that read it. The form it changes is one tab
    // away, and the answer it writes is the answer that tab paints.
    await showTab('Rules');
    await expect(page.locator('[data-branch-demo]')).toBeVisible();
    await expect(page.locator('[data-branch-state]')).toHaveAttribute('data-branch-state', 'shown');

    await page.locator('#branch-controller').selectOption('repair');
    await expect(page.locator('[data-branch-state]')).toHaveAttribute(
      'data-branch-state',
      'hidden',
    );
    await showTab('Form');
    await expect(control(page, 'f_access_contact')).toHaveCount(0);

    await showTab('Rules');
    await page.locator('#branch-controller').selectOption('installation');
    await expect(page.locator('[data-branch-state]')).toHaveAttribute('data-branch-state', 'shown');
    await showTab('Form');
    await expect(control(page, 'f_access_contact')).toBeVisible();
  });
});

test.describe('the control bar', () => {
  test('the principal switch removes a withheld value from the DOM and the payload', async ({
    page,
  }) => {
    await openFixture(page, 'signup');
    await expect(control(page, 'f_email')).toBeVisible();

    await openSettings(page);
    await page.locator('#principal-select').selectOption('auditor');
    await expect(control(page, 'f_email')).toHaveCount(0);
    await expect(control(page, 'f_full_name')).toBeVisible();
    await expect(page.locator('input[value="ada@example.com"]')).toHaveCount(0);

    await actAs(page, 'auditor');
    const response = await page.request.get('/api/fixtures/signup');
    const body = (await response.json()) as {
      values: Record<string, unknown>;
      redacted: { fieldId: string }[];
      withheld: { fieldId: string }[];
    };
    expect(Object.keys(body.values)).not.toContain('f_email');
    expect(Object.keys(body.values)).not.toContain('f_phone');
    // A hidden field is in the payload nowhere and named nowhere: the two handoff lists state
    // the values the projection withholds, and this one it does not deliver at all.
    expect(body.redacted).toEqual([]);
    expect(body.withheld).toEqual([]);
  });

  test('the locale switch changes a visible label and announces the chrome locale', async ({
    page,
  }) => {
    await openFixture(page, 'signup');
    await openSettings(page);
    await page
      .getByRole('navigation', { name: 'Language' })
      .getByRole('button', { name: 'es', exact: true })
      .click();

    await expect(page.getByRole('heading', { name: 'Tus datos' })).toBeVisible();
    await expect(page.locator('[data-locale="es"]')).toHaveAttribute('lang', 'es');
    // This page carries one form in one locale at a time, so the document itself takes the
    // language it is painting: a screen reader voices the Spanish shell as Spanish rather than
    // as an English document containing a Spanish island. The host's own chrome marks itself
    // English, so its words are still voiced as the language they are written in.
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await expect(page.locator('.app-bar')).toHaveAttribute('lang', 'en');
    await expect(page.locator('[data-readiness]')).toHaveAttribute('lang', 'es');
  });

  test('offline mode labels itself and still evaluates the record', async ({ page }) => {
    await openFixture(page, 'signup');
    await openSettings(page);
    await page.getByLabel('Simulate offline').check();
    await expect(page.locator('main[data-offline="true"]')).toBeVisible();
    await expect(page.locator('[data-offline-note]')).toContainText('Offline');

    await submit(page);
    await expect(page.locator('[data-report-origin="offline"]')).toContainText(
      'Offline evaluation',
    );
    await expect(page.getByTestId('report')).toContainText('"reportHash"');
  });
});

test.describe('the sealed report and the records', () => {
  test('a successful submit is announced, focused and listed with its hash', async ({ page }) => {
    await openFixture(page, 'signup');
    await submit(page);

    // WCAG 4.1.3 and 2.4.3: the outcome is announced and focus lands on the report itself.
    await expect(page.locator('[data-submit-status]')).toContainText(
      'Your answers have been recorded.',
    );
    await expect(
      page.getByRole('heading', { name: 'Your form was sent', exact: true }),
    ).toBeFocused();

    await page.getByRole('tab', { name: 'Records' }).click();
    const record = page.locator('[data-record-list] [data-record]').first();
    await expect(record).toBeVisible();
    await expect(record).toContainText('PASS');
    await expect(record.locator('code')).toHaveText(/^[0-9a-f]{64}$/);

    await record.click();
    await expect(page.getByRole('tab', { name: 'Report' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.locator('[data-report-origin="server"]')).toContainText(
      'Sealed by the server',
    );
    await expect(page.locator('[data-report-hash]')).toHaveText(/^[0-9a-f]{64}$/);
  });

  test('the Report tab asks the server to seal the record as it stands', async ({ page }) => {
    await openFixture(page, 'signup');
    await page.getByRole('tab', { name: 'Report' }).click();
    await page.getByRole('button', { name: "Get the server's sealed report" }).click();
    await expect(page.locator('[data-report-origin="server"]')).toBeVisible();
    await expect(page.locator('[data-report-hash]')).toHaveText(/^[0-9a-f]{64}$/);
    await expect(page.locator('[data-report-verdict]')).toHaveText('PASS');
  });
});
