import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { storyEntries, storyUrl, waitForStory } from './stories.js';
import type { StoryEntry } from './stories.js';

/**
 * The review artifact: one screenshot per control, plus the state matrix on one representative.
 *
 * The output lives under `reports/storybook/controls/`, which the repository already ignores,
 * so a review run never commits build output. `pnpm storybook:screenshots` writes it after a
 * build; the paths are reported in the storybook README.
 */

const OUT = path.resolve('reports/storybook/controls');

const TEXT_STATES = ['rest', 'invalid', 'required', 'read-only', 'disabled', 'masked'] as const;

async function openStory(
  page: Page,
  entry: StoryEntry,
  args?: Readonly<Record<string, string>>,
): Promise<void> {
  const response = await page.goto(storyUrl(entry.id, args), { waitUntil: 'load' });
  expect(response?.status(), entry.id).toBe(200);
  await waitForStory(page, entry.id);
}

test.describe('@screenshots control matrix', () => {
  test('captures every control story and the text state matrix', async ({ page, request }) => {
    await mkdir(OUT, { recursive: true });
    const stories = await storyEntries(request);
    const controls = stories.filter((entry) => entry.title === 'Controls');
    expect(controls.length).toBeGreaterThanOrEqual(31);

    for (const control of controls) {
      await openStory(page, control);
      await page.screenshot({ path: path.join(OUT, `${control.id}.png`), fullPage: true });
    }

    const text = controls.find((entry) => entry.name === 'Text');
    expect(text, 'the Controls/Text story is in the built index').toBeDefined();
    if (text === undefined) return;

    for (const state of TEXT_STATES) {
      await openStory(page, text, { state });
      await page.screenshot({
        path: path.join(OUT, `${text.id}--${state}.png`),
        fullPage: true,
      });
    }
    for (const [suffix, args] of [
      ['rtl', { direction: 'rtl' }],
      ['320', { device: '320' }],
      ['rtl-320', { direction: 'rtl', device: '320' }],
    ] as const) {
      await openStory(page, text, args);
      await page.screenshot({
        path: path.join(OUT, `${text.id}--${suffix}.png`),
        fullPage: true,
      });
    }
  });
});
