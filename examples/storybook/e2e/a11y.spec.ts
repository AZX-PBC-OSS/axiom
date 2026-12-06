import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { CONTROL_STATES } from '../src/fixtures/control-fixtures.js';
import type { ControlState } from '../src/fixtures/control-fixtures.js';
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

const STATE_WITNESS: Readonly<Record<ControlState, string>> = {
  rest: 'Rest:',
  invalid: 'Invalid:',
  required: 'Required:',
  'read-only': 'Read-only:',
  disabled: 'Disabled:',
  masked: 'Masked:',
  write_only: 'Write-only:',
};

const COMPLEX_CONTROL_NAMES = [
  'Address',
  'Map',
  'Date',
  'Datetime',
  'Time',
  'Timeslot',
  'Combobox',
  'Slider',
  'Rank',
  'Multiselect',
  'Quantity',
  'Money',
  'Percentage',
  'Rating',
] as const;

const COMPLEX_STATES: readonly ControlState[] = [
  'invalid',
  'disabled',
  'read-only',
  'masked',
  'write_only',
] as const;

interface MatrixVariant {
  readonly label: string;
  readonly state?: ControlState;
  readonly direction?: 'ltr' | 'rtl';
  readonly device?: 'auto' | '320';
  readonly globals?: string;
}

function argsOf(variant: MatrixVariant): Readonly<Record<string, string>> | undefined {
  const args: Record<string, string> = {};
  if (variant.state !== undefined) args['state'] = variant.state;
  if (variant.direction !== undefined) args['direction'] = variant.direction;
  if (variant.device !== undefined) args['device'] = variant.device;
  return Object.keys(args).length === 0 ? undefined : args;
}

/** Proves the requested Storybook args and globals took effect in the rendered DOM before axe runs. */
async function assertVariantWitness(
  page: Page,
  variant: MatrixVariant,
  context: string,
): Promise<void> {
  if (variant.globals === 'scheme:dark') {
    await expect(page.locator('html'), `${context}: dark scheme`).toHaveAttribute(
      'data-ax-scheme',
      'dark',
    );
  }
  if (variant.direction === 'rtl') {
    await expect(
      page.locator('#storybook-root [dir="rtl"]').first(),
      `${context}: rtl`,
    ).toBeVisible();
  }
  if (variant.device === '320') {
    await expect(page.locator('#storybook-root .sb-device-320'), `${context}: 320px`).toBeVisible();
  }
  if (variant.state !== undefined) {
    await expect(page.locator('#storybook-root .sb-note'), `${context}: state note`).toContainText(
      STATE_WITNESS[variant.state],
    );
  }
}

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
  globals?: string,
): Promise<void> {
  const base = storyUrl(entry.id, args);
  const url = globals === undefined ? base : `${base}&globals=${globals}`;
  const response = await page.goto(url, { waitUntil: 'load' });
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

    const variants: readonly MatrixVariant[] = [
      ...CONTROL_STATES.map((state) => ({ label: `state=${state}`, state })),
      { label: 'direction=rtl', direction: 'rtl' },
      { label: 'device=320', device: '320' },
      {
        label: 'state=invalid, direction=rtl, device=320',
        state: 'invalid',
        direction: 'rtl',
        device: '320',
      },
    ];
    const failures: string[] = [];
    for (const variant of variants) {
      await openStory(page, text, argsOf(variant), variant.globals);
      await assertVariantWitness(page, variant, `Text[${variant.label}]`);
      const violations = await violationsOf(page);
      if (violations.length > 0) {
        failures.push(`${variant.label}: ${violations.join(' | ')}`);
      }
    }
    expect(failures, 'axe violations across the control state matrix').toEqual([]);
  });

  test('complex controls stay axe-clean across dark mode, RTL, 320px, and access states', async ({
    page,
    request,
  }) => {
    const stories = await storyEntries(request);
    const failures: string[] = [];
    for (const name of COMPLEX_CONTROL_NAMES) {
      const entry = stories.find((story) => story.title === 'Controls' && story.name === name);
      expect(entry, `Controls/${name} story is in the built index`).toBeDefined();
      if (entry === undefined) continue;

      const matrix: readonly MatrixVariant[] = [
        { label: 'dark', globals: 'scheme:dark' },
        { label: 'rtl', direction: 'rtl' },
        { label: '320', device: '320' },
        ...COMPLEX_STATES.map((state) => ({ label: state, state })),
      ];
      for (const variant of matrix) {
        await openStory(page, entry, argsOf(variant), variant.globals);
        await assertVariantWitness(page, variant, `${name}[${variant.label}]`);
        const violations = await violationsOf(page);
        if (violations.length > 0) {
          failures.push(`${name}[${variant.label}]: ${violations.join(' | ')}`);
        }
      }
    }
    expect(failures, 'axe violations across complex controls matrix').toEqual([]);
  });
});
