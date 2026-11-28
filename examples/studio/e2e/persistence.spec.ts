import { expect, test } from '@playwright/test';

/**
 * **The working draft survives a reload** — the one durability the Studio can offer.
 *
 * The edit is one whole document written through the source door, and the reload follows the
 * committed edit immediately: the 400 ms debounce cannot have settled, so this exercises the
 * `pagehide` flush rather than the ordinary timer. The question must still be in the editor and
 * the session must say it was restored.
 *
 * The edit is the source editor rather than the palette because the shell is being reskinned in a
 * parallel lane; the textarea and its apply action are the session's own door and the paper trail
 * this proof needs. The open and the assertions use only the studio's durable attributes.
 */
test.describe('the unsaved draft', () => {
  test('keeps a question through a reload in the middle of an edit', async ({ page }) => {
    await page.goto('/');
    await page.locator('[data-fixture="time_window_booking"]').click();
    await expect(page.locator('[data-document]')).toBeVisible();

    await page.getByRole('tab', { name: 'Source' }).click();
    const textarea = page.locator('#source-text');
    const text = await textarea.inputValue();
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
    await textarea.fill(JSON.stringify(document_, null, 2));
    await page.getByRole('button', { name: 'Apply changes' }).click();
    // The status is painted in the same commit that swaps the draft, so the reload below follows
    // a committed edit. It is still inside the 400 ms debounce window, which is the point.
    await expect(page.locator('[data-source-status="applied"]')).toBeVisible();

    // The bytes the editor shows after the apply are the document's canonical spelling; the
    // reload must restore exactly those bytes, not a re-serialised near-copy.
    const saved = await textarea.inputValue();
    await page.reload();

    await expect(page.getByText(/Restored your unsaved work from \d{2}:\d{2}/u)).toBeVisible();
    await page.getByRole('tab', { name: 'Source' }).click();
    await expect(page.locator('#source-text')).toHaveValue(saved);
    await page.getByRole('tab', { name: 'Questions' }).click();
    await expect(
      page.getByRole('button', { name: 'Reviewer note', exact: true }).first(),
    ).toBeVisible();
    await expect(page.getByText(/could not save this draft/u)).toHaveCount(0);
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
    const textarea = page.locator('#source-text');
    const source = await textarea.inputValue();
    await textarea.fill(source.replace('What is this window for?', 'What is this slot for?'));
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

  test('two tabs share one draft entry; the last write wins, and no document is blended', async ({
    context,
  }) => {
    // The draft key is per surface, so two tabs on the same document share one `localStorage`
    // entry. The chosen behaviour is last-writer-wins per whole document: a tab writes its entire
    // draft on the autosave timer and again on `pagehide`, so whichever tab writes or reloads last
    // is the document a later reload opens. Tabs never merge, and a tab that stays open keeps its
    // own in-memory draft until its next write. This test pins that behaviour rather than leaving
    // two tabs to corrupt each other silently.
    const first = await context.newPage();
    await first.goto('/');
    await first.locator('[data-fixture="time_window_booking"]').click();
    await first.getByRole('tab', { name: 'Source' }).click();

    // The second tab opens the same fixture before either tab edits, so boot has no draft payload
    // to restore: both tabs start from the fixture's own text and each makes the edit it asserts.
    // Opening it after the first edit let `readBoot` restore that payload and the second edit
    // replaced a sentence that was no longer there, so the test could pass with one edit only.
    const second = await context.newPage();
    await second.goto('/');
    await second.locator('[data-fixture="time_window_booking"]').click();
    await second.getByRole('tab', { name: 'Source' }).click();

    const firstSource = (await first.locator('#source-text').inputValue()).replace(
      'What is this window for?',
      'Which window does the visitor want?',
    );
    const secondSource = (await second.locator('#source-text').inputValue()).replace(
      'What is this window for?',
      'Which slot would you like?',
    );
    expect(firstSource).not.toBe(secondSource);

    await first.locator('#source-text').fill(firstSource);
    await first.getByRole('button', { name: 'Apply changes' }).click();
    await expect(first.locator('[data-source-status="applied"]')).toBeVisible();
    const firstSaved = await first.locator('#source-text').inputValue();

    await second.locator('#source-text').fill(secondSource);
    await second.getByRole('button', { name: 'Apply changes' }).click();
    await expect(second.locator('[data-source-status="applied"]')).toBeVisible();
    const secondSaved = await second.locator('#source-text').inputValue();
    expect(secondSaved).not.toBe(firstSaved);

    // Reloading the first tab flushes *its* in-memory draft on pagehide, so the last write is
    // first's document — whole, with no field from the second tab. That is the pinned behaviour:
    // the shared entry always holds one complete document, and the banner says it was restored.
    await first.reload();
    await expect(first.getByText(/Restored your unsaved work from \d{2}:\d{2}/u)).toBeVisible();
    await first.getByRole('tab', { name: 'Source' }).click();
    await expect(first.locator('#source-text')).toHaveValue(firstSaved);
    await expect(first.locator('#source-text')).not.toHaveValue(secondSaved);

    // The second tab still holds its own draft in memory; reloading it after its own write
    // restores that whole document, not a blend of the two.
    await second.reload();
    await second.getByRole('tab', { name: 'Source' }).click();
    await expect(second.locator('#source-text')).toHaveValue(secondSaved);
  });
});
