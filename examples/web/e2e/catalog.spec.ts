import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * **A host catalog the reader can search.**
 *
 * The catalog fixture serves five hundred measures from a local loader, so paging is not the only way
 * through the domain: typing narrows it, one match can be committed, and the committed measure
 * survives a further search without becoming the text in the entry. Every fact is read from the
 * built application, not from a fixture the browser pretends to have.
 */

const MEASURE = 'measure_003';
const MEASURE_LABEL = 'Heat pump 003';

function combobox(page: Page) {
  return page.locator('[data-binding="f_measure"] input[role="combobox"]');
}

function options(page: Page) {
  return page.locator('[data-binding="f_measure"] [role="option"]');
}

async function openCatalogFixture(page: Page): Promise<void> {
  await page.goto('/?fixture=catalog');
  await expect(page.locator('[data-render-tree]')).toBeVisible();
  await expect(combobox(page)).toHaveValue('');
}

test.describe('the searched catalog', () => {
  test('narrows five hundred measures to one, commits it, and keeps it through a further search', async ({
    page,
  }) => {
    await openCatalogFixture(page);

    // The domain is longer than one page, so the host answers a bounded page and the reader can
    // ask for the next one rather than the whole catalog arriving at once.
    await combobox(page).click();
    await expect(options(page).first()).toBeVisible();
    await expect(page.locator('[data-options-more]')).toBeVisible();

    // A broad search still exceeds one page. Moving to the paging action blurs the entry first;
    // the press must retain this query and append its next matches rather than restore page one.
    await combobox(page).fill('heat pump');
    await expect(options(page)).toHaveCount(50);
    await page.locator('[data-options-more] button').click();
    await expect(options(page)).toHaveCount(63);

    // Typing is a search, not an answer: the record is untouched while the reader looks.
    await combobox(page).fill('heat pump 003');
    await expect(options(page)).toHaveCount(1);
    await expect(options(page).first()).toHaveText(MEASURE_LABEL);
    await expect(page.locator('[data-committed-measure]')).toHaveText('none');

    // Enter chooses the entry the reader is looking at.
    await combobox(page).press('Enter');
    await expect(page.locator('[data-committed-measure]')).toHaveAttribute(
      'data-committed-measure',
      MEASURE,
    );
    await expect(combobox(page)).toHaveValue(MEASURE_LABEL);

    // A further search narrows the list again and leaves the record alone: the committed measure
    // is not one of the matches, and the entry states the committed value rather than the search
    // once the reader drops it.
    await combobox(page).fill('loft insulation 001');
    await expect(options(page).first()).toHaveText('Loft insulation 001');
    await expect(page.locator('[data-committed-measure]')).toHaveAttribute(
      'data-committed-measure',
      MEASURE,
    );
    await combobox(page).press('Escape');
    await expect(combobox(page)).toHaveValue(MEASURE_LABEL);
    await expect(page.locator('[data-committed-measure]')).toHaveAttribute(
      'data-committed-measure',
      MEASURE,
    );
  });

  test('states an unmatched search without writing it to the record', async ({ page }) => {
    await openCatalogFixture(page);

    await combobox(page).fill('nothing in this catalog matches');
    await expect(page.locator('[data-empty-options]')).toHaveText('No options match that search.');
    await expect(page.locator('[role="alert"]')).toHaveCount(0);

    // Enter on text that names no option writes nothing: the committed value never becomes the
    // reader's free text.
    await combobox(page).press('Enter');
    await expect(page.locator('[data-committed-measure]')).toHaveText('none');
    await expect(combobox(page)).toHaveValue('nothing in this catalog matches');
  });
});
