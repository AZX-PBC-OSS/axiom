import { expect, test } from '@playwright/test';
import { addBlock, pageTab, sourceText, writeSource } from './journeys.js';

/**
 * **What the Studio keeps on this device**: the one durability it can offer.
 *
 * The draft and the ledger of copied machine text are one saved record, so a reload restores both:
 * the edit the author had not applied, the copied text that still stops the publish gate, and the
 * conflict a second tab states rather than resolving for the author. The first case makes its edit
 * and reloads inside the 400 ms debounce, so it exercises the `pagehide` flush rather than the
 * ordinary timer. Every assertion reads a durable attribute the page paints.
 */
test.describe('the saved draft', () => {
  test('keeps a question through a reload in the middle of an edit', async ({ page }) => {
    await page.goto('/');
    await page.locator('[data-fixture="time_window_booking"]').click();
    await expect(page.locator('[data-document]')).toBeVisible();

    await page.getByRole('tab', { name: 'Source' }).click();
    const text = await sourceText(page);
    const document_ = JSON.parse(text) as {
      locales?: readonly string[];
      fields: { fieldId: string; primitive: string; control: string; labelKey: string }[];
      layout: { children?: { kind: string; fieldId?: string; colSpan?: number }[] }[];
      messages: Record<string, Record<string, string>>;
    };
    const label = 'field.f_reload_note';
    document_.fields.push({
      fieldId: 'f_reload_note',
      primitive: 'string',
      control: 'text',
      labelKey: label,
    });
    document_.messages[label] = Object.fromEntries(
      (document_.locales ?? ['en']).map((locale) => [locale, 'Reviewer note']),
    );
    document_.layout[0]?.children?.push({
      kind: 'field',
      fieldId: 'f_reload_note',
      colSpan: 1,
    });
    await writeSource(page, JSON.stringify(document_, null, 2));
    await page.getByRole('button', { name: 'Apply changes' }).click();
    // The status is painted in the same commit that swaps the draft, so the reload below follows
    // a committed edit. It is still inside the 400 ms debounce window, which is the point.
    await expect(page.locator('[data-source-status="applied"]')).toBeVisible();

    // The bytes the editor shows after the apply are the draft's presentation spelling; the
    // reload must restore exactly those bytes, not a re-serialised near-copy.
    const saved = await sourceText(page);
    await page.reload();

    await expect(page.getByText(/Restored your unsaved work from \d{2}:\d{2}/u)).toBeVisible();
    await page.getByRole('tab', { name: 'Source' }).click();
    expect(await sourceText(page)).toBe(saved);
    await page.getByRole('tab', { name: 'Questions' }).click();
    await expect(
      page.getByRole('button', { name: 'Reviewer note', exact: true }).first(),
    ).toBeVisible();
    await expect(page.getByText(/could not save this draft/u)).toHaveCount(0);
  });

  test('keeps copied text a publish decision through a reload', async ({ page }) => {
    await page.goto('/');
    await page.locator('[data-fixture="lookup_rates"]').click();
    await expect(page.locator('[data-document]')).toBeVisible();

    // A question whose Spanish text nobody has written yet, then the host's own convenience: the
    // default language's text under the missing tag, which is copied text and not a translation.
    await addBlock(page, /^Short text/, { Label: 'Rate note' });
    await pageTab(page, 'Translations').click();
    const work = page.locator('[data-missing-translations]');
    await expect(work).toHaveAttribute('data-missing-count', '1');
    await page.locator('[data-copy-default]').click();
    await expect(work).toHaveAttribute('data-copied-count', '1');
    await expect(page.locator('[data-copied-outstanding]')).toBeVisible();

    await pageTab(page, 'Publish').click();
    const evidence = page.locator('[data-machine-evidence]');
    await expect(evidence).toHaveAttribute('data-machine-unwaived', '1');
    await expect(page.locator('[data-check="machine"]')).toHaveAttribute('data-state', 'fail');
    await expect(page.locator('[data-publish]')).toHaveAttribute('data-publish', 'not-ready');
    await expect(page.locator('[data-publish-action]')).toBeDisabled();

    // Reloading restores the debt with the draft, so the gate cannot read as green for text the
    // author never translated.
    await page.reload();
    await expect(page.getByText(/Restored your unsaved work from \d{2}:\d{2}/u)).toBeVisible();
    await expect(page.locator('[data-machine-evidence]')).toHaveAttribute(
      'data-machine-unwaived',
      '1',
    );
    await expect(page.locator('[data-publish]')).toHaveAttribute('data-publish', 'not-ready');
    await expect(page.locator('[data-publish-action]')).toBeDisabled();

    await pageTab(page, 'Translations').click();
    await expect(page.locator('[data-missing-translations]')).toHaveAttribute(
      'data-copied-count',
      '1',
    );
    await expect(page.locator('[data-copied-outstanding]')).toBeVisible();
  });

  test('says so when the browser refuses the write, instead of dropping the draft', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const original = Storage.prototype.setItem;
      // The draft key is derived from the open surface, so the refusal names the Studio's own
      // namespace rather than one spelling of a key: a test that pinned `draft.v1` kept passing
      // its setup while the build had moved to a per-surface `draft.v2` entry, and this case
      // asserted a sentence no code path reached.
      Storage.prototype.setItem = function setItem(key: string, value: string): void {
        // Refuse the payload write itself, not the pointer or quarantine copy: naming the
        // surface entry proves the failure the banner describes is the draft's own write.
        if (key.startsWith('axiom.studio.draft.v2.fixture.')) {
          throw new DOMException('the quilt is full', 'QuotaExceededError');
        }
        original.call(this, key, value);
      };
    });
    await page.goto('/');
    await page.locator('[data-fixture="time_window_booking"]').click();
    await page.getByRole('tab', { name: 'Source' }).click();
    const source = await sourceText(page);
    await writeSource(page, source.replace('What is this window for?', 'What is this slot for?'));
    await page.getByRole('button', { name: 'Apply changes' }).click();
    await expect(page.locator('[data-source-status="applied"]')).toBeVisible();

    // The page says the browser would not take the draft; the edit itself is still in memory.
    await expect(page.getByText(/could not save this draft/u)).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Questions' })).toBeEnabled();

    // Only the payload write is refused. The pointer that names the open surface is a different
    // write and must still land, which is what the narrow refusal above distinguishes.
    const pointer = await page.evaluate(() =>
      globalThis.localStorage.getItem('axiom.studio.draft.v2.last-opened'),
    );
    expect(pointer).not.toBeNull();
  });

  test('two tabs on one draft: another tab’s document is a stated conflict, never a silent overwrite', async ({
    context,
  }) => {
    // The draft key is per surface, so two tabs on the same document share one `localStorage`
    // entry. Each tab writes its whole draft on the autosave timer and again on `pagehide`, and
    // the entry states one of those documents, never a blend. When the document it holds is not
    // the one a tab is editing, that tab stops writing and says so: replacing work it has never
    // seen is the author's decision, and keeping the tab's own work is the other choice.
    // Open both tabs at the gallery before either selects a fixture: creating the second page
    // hides the first, which triggers its `visibilitychange` flush and writes the last-opened
    // pointer into shared storage if a draft is already open. Both tabs then open the same
    // fixture before either edits so each starts from the fixture's own text.
    const first = await context.newPage();
    await first.goto('/');
    await expect(first.locator('[data-fixture="time_window_booking"]')).toBeVisible();

    const second = await context.newPage();
    await second.goto('/');
    await expect(second.locator('[data-fixture="time_window_booking"]')).toBeVisible();

    await first.locator('[data-fixture="time_window_booking"]').click();
    await first.getByRole('tab', { name: 'Source' }).click();

    await second.locator('[data-fixture="time_window_booking"]').click();
    await second.getByRole('tab', { name: 'Source' }).click();

    const firstSource = (await sourceText(first)).replace(
      'What is this window for?',
      'Which window does the visitor want?',
    );
    const secondSource = (await sourceText(second)).replace(
      'What is this window for?',
      'Which slot would you like?',
    );
    expect(firstSource).not.toBe(secondSource);

    await writeSource(first, firstSource);
    await first.getByRole('button', { name: 'Apply changes' }).click();
    await expect(first.locator('[data-source-status="applied"]')).toBeVisible();
    const firstSaved = await sourceText(first);

    await writeSource(second, secondSource);
    await second.getByRole('button', { name: 'Apply changes' }).click();
    await expect(second.locator('[data-source-status="applied"]')).toBeVisible();
    const secondSaved = await sourceText(second);
    expect(secondSaved).not.toBe(firstSaved);

    // The second tab writes last, so its write is the one that would replace a document it has
    // never seen: it states the choice instead of making it. Its own edit stays on screen, and
    // nothing it holds is blended into the entry.
    await expect(second.locator('[data-adopt-foreign]')).toBeVisible();
    await expect(second.locator('[data-keep-mine]')).toBeVisible();
    expect(await sourceText(second)).toBe(secondSaved);

    // The entry holds the first tab's document whole, so reloading that tab restores it.
    await first.reload();
    expect(await sourceText(first)).toBe(firstSaved);

    // The blocked write never landed: reloading the second tab opens the first tab's document,
    // not a blend of the two.
    await second.reload();
    expect(await sourceText(second)).toBe(firstSaved);
  });

  test('a tab that keeps its own draft writes it, and the next reload opens it', async ({
    context,
  }) => {
    const first = await context.newPage();
    await first.goto('/');
    await expect(first.locator('[data-fixture="time_window_booking"]')).toBeVisible();

    const second = await context.newPage();
    await second.goto('/');
    await expect(second.locator('[data-fixture="time_window_booking"]')).toBeVisible();

    await first.locator('[data-fixture="time_window_booking"]').click();
    await first.getByRole('tab', { name: 'Source' }).click();

    await second.locator('[data-fixture="time_window_booking"]').click();
    await second.getByRole('tab', { name: 'Source' }).click();

    const firstSource = (await sourceText(first)).replace(
      'What is this window for?',
      'Which window does the visitor want?',
    );
    const secondSource = (await sourceText(second)).replace(
      'What is this window for?',
      'Which slot would you like?',
    );
    await writeSource(first, firstSource);
    await first.getByRole('button', { name: 'Apply changes' }).click();
    await expect(first.locator('[data-source-status="applied"]')).toBeVisible();
    const firstSourceSaved = await sourceText(first);

    await writeSource(second, secondSource);
    await second.getByRole('button', { name: 'Apply changes' }).click();
    await expect(second.locator('[data-source-status="applied"]')).toBeVisible();
    const secondSaved = await sourceText(second);
    expect(secondSaved).not.toBe(firstSourceSaved);

    await expect(second.locator('[data-keep-mine]')).toBeVisible();
    await second.locator('[data-keep-mine]').click();
    // The conflict is resolved, so the notice goes and the next write is this tab's own.
    await expect(second.locator('[data-keep-mine]')).toHaveCount(0);

    await second.reload();
    await expect(second.getByText(/Restored your unsaved work from \d{2}:\d{2}/u)).toBeVisible();
    expect(await sourceText(second)).toBe(secondSaved);
  });
});
