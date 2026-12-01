import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { storyEntries, storyUrl, waitForStory } from './stories.js';
import type { StoryEntry } from './stories.js';

/**
 * The automated axe gate over every story in the built storybook.
 *
 * `@storybook/addon-a11y` supplies the panel and the rules; this sweep is the run that fails
 * CI. It reads the built index, so it sees the stories the build emitted rather than a list
 * someone forgot to extend. It also sweeps the control state matrix as URL args, because the
 * default state of a control story is only the first cell.
 */

const CONTROL_STATES = ['rest', 'invalid', 'required', 'read-only', 'disabled', 'masked'] as const;

/** The violations, one sentence each, in the shape a failing assertion prints usefully. */
async function violationsOf(page: Page): Promise<readonly string[]> {
  const results = await new AxeBuilder({ page }).include('#storybook-root').analyze();
  return results.violations.map((violation) => {
    const targets = violation.nodes.flatMap((node) => node.target).join(', ');
    return `${violation.id} [${violation.impact ?? 'unknown'}] ${violation.help} — ${targets}`;
  });
}

/** Open one story and wait until the adapter has painted it. */
async function openStory(
  page: Page,
  entry: StoryEntry,
  args?: Readonly<Record<string, string>>,
): Promise<void> {
  const response = await page.goto(storyUrl(entry.id, args), { waitUntil: 'load' });
  expect(response?.status(), entry.id).toBe(200);
  await waitForStory(page, entry.id);
}

test.describe('@a11y story sweep', () => {
  test('every story in the built index has no axe violation', async ({ page, request }) => {
    const stories = await storyEntries(request);
    const failures: string[] = [];
    for (const story of stories) {
      await openStory(page, story);
      let violations: readonly string[];
      try {
        violations = await violationsOf(page);
      } catch (error) {
        throw new Error(`${story.id}: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (violations.length > 0) {
        failures.push(`${story.id}: ${violations.join(' | ')}`);
      }
    }
    expect(failures, 'axe violations across the built storybook').toEqual([]);
  });

  test('the scheme global paints a story dark and keeps it axe-clean', async ({
    page,
    request,
  }) => {
    const stories = await storyEntries(request);
    const text = stories.find((entry) => entry.title === 'Controls' && entry.name === 'Text');
    expect(text, 'the Controls/Text story is in the built index').toBeDefined();
    if (text === undefined) return;

    await page.goto(`${storyUrl(text.id)}&globals=scheme:dark`, { waitUntil: 'load' });
    await waitForStory(page, text.id);
    await expect(page.locator('html')).toHaveAttribute('data-ax-scheme', 'dark');
    const accent = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--ax-accent').trim(),
    );
    expect(accent).toBe('#6d8bff');
    expect(await violationsOf(page)).toEqual([]);
  });

  test('the control state matrix has no axe violation', async ({ page, request }) => {
    const stories = await storyEntries(request);
    const text = stories.find((entry) => entry.title === 'Controls' && entry.name === 'Text');
    expect(text, 'the Controls/Text story is in the built index').toBeDefined();
    if (text === undefined) return;

    const variants: readonly Readonly<Record<string, string>>[] = [
      ...CONTROL_STATES.map((state) => ({ state })),
      { direction: 'rtl' },
      { device: '320' },
      { state: 'invalid', direction: 'rtl', device: '320' },
    ];
    const failures: string[] = [];
    for (const args of variants) {
      await openStory(page, text, args);
      const violations = await violationsOf(page);
      if (violations.length > 0) {
        const label = Object.entries(args)
          .map(([key, value]) => `${key}=${value}`)
          .join(', ');
        failures.push(`${label}: ${violations.join(' | ')}`);
      }
    }
    expect(failures, 'axe violations across the control state matrix').toEqual([]);
  });
});
