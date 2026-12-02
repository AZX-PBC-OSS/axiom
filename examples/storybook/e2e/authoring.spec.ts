import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { storyUrl, waitForStory } from './stories.js';

const RULE_BUILDER = 'authoring--rule-builder-story';

async function openRuleBuilder(page: Page): Promise<void> {
  await page.goto(storyUrl(RULE_BUILDER));
  await waitForStory(page, RULE_BUILDER);
}

async function trackCount(page: Page, selector: string): Promise<number> {
  return page
    .locator(selector)
    .first()
    .evaluate((element) => {
      const tracks = window.getComputedStyle(element).gridTemplateColumns;
      if (tracks === 'none') return 0;
      return tracks.split(/\s+/u).filter((track) => track !== '').length;
    });
}

test('authoring states use the shared geometry in the rendered controls', async ({ page }) => {
  await openRuleBuilder(page);
  await page.getByLabel('What it does', { exact: true }).selectOption('block-submission');

  const requiredLabel = page.locator('.axb-field--required .axb-field__label').first();
  const marker = await requiredLabel.evaluate((element) => {
    const style = window.getComputedStyle(element, '::after');
    return { content: style.content, color: style.color };
  });
  expect(marker).toEqual({ content: '" *" / ""', color: 'rgb(180, 35, 24)' });

  const checkRow = page.locator('.axb-check').first();
  await expect(checkRow).toHaveCSS('min-height', '44px');
  const checkbox = checkRow.locator('input[type="checkbox"]');
  await expect(checkbox).toBeChecked();
  await expect(checkbox).toHaveCSS('inline-size', '18px');
  await expect(checkbox).toHaveCSS('block-size', '18px');
  await expect(checkbox).toHaveCSS('border-radius', '2px');
  await expect(checkbox).toHaveCSS('background-color', 'rgb(43, 92, 255)');
  const tickOpacity = await checkbox.evaluate(
    (element) => window.getComputedStyle(element, '::after').opacity,
  );
  expect(tickOpacity).toBe('1');

  const summary = page.locator('.axb-advanced > summary').first();
  await expect(summary).toHaveCSS('min-height', '44px');

  const message = page.getByRole('textbox', { name: 'Message name', exact: true });
  await message.focus();
  await expect(message).toHaveCSS('outline-width', '2px');
  await expect(message).toHaveCSS('outline-offset', '2px');
});

test('forced colours preserve checked and invalid states', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openRuleBuilder(page);
  await page.getByLabel('What it does', { exact: true }).selectOption('block-submission');

  const checkbox = page.locator('.axb-check input[type="checkbox"]').first();
  await expect(checkbox).toBeChecked();
  const checkedPair = await checkbox.evaluate((element) => {
    const highlight = document.createElement('span');
    const highlightText = document.createElement('span');
    highlight.style.color = 'Highlight';
    highlightText.style.color = 'HighlightText';
    document.body.append(highlight, highlightText);
    const pair = {
      background: window.getComputedStyle(element).backgroundColor,
      expectedBackground: window.getComputedStyle(highlight).color,
      tick: window.getComputedStyle(element).color,
      expectedTick: window.getComputedStyle(highlightText).color,
    };
    highlight.remove();
    highlightText.remove();
    return pair;
  });
  expect(checkedPair.background).toBe(checkedPair.expectedBackground);
  expect(checkedPair.tick).toBe(checkedPair.expectedTick);

  const message = page.getByRole('textbox', { name: 'Message name', exact: true });
  await message.focus();
  await message.evaluate((element) => element.blur());
  await expect(message).toHaveAttribute('aria-invalid', 'true');
  await expect(message).toHaveCSS('border-top-width', '2px');
  const invalidColour = await message.evaluate((element) => {
    const mark = document.createElement('span');
    mark.style.color = 'Mark';
    document.body.append(mark);
    const colour = {
      border: window.getComputedStyle(element).borderTopColor,
      expected: window.getComputedStyle(mark).color,
    };
    mark.remove();
    return colour;
  });
  expect(invalidColour.border).toBe(invalidColour.expected);
});

test('every authoring grid collapses on its host container width', async ({ page }) => {
  await openRuleBuilder(page);
  await page.getByLabel('What it does', { exact: true }).selectOption('block-submission');
  const condition = page.locator('.axb-condition').first();
  await condition.getByRole('combobox', { name: 'Is', exact: true }).selectOption('equals');
  await expect
    .poll(
      () => trackCount(page, '.axb-operand__row'),
      'the operand row starts with multiple tracks',
    )
    .toBeGreaterThan(1);
  await condition.getByRole('combobox', { name: 'Is', exact: true }).selectOption('between');
  await expect
    .poll(() => trackCount(page, '.axb-between'), 'the between row starts with multiple tracks')
    .toBeGreaterThan(1);
  await condition.getByRole('combobox', { name: 'Match', exact: true }).selectOption('and');
  await expect
    .poll(
      () => trackCount(page, '.axb-condition__children'),
      'the condition children start with multiple tracks',
    )
    .toBeGreaterThan(1);
  await expect
    .poll(
      () => trackCount(page, '.axb-validation__row'),
      'the validation row starts with multiple tracks',
    )
    .toBeGreaterThan(1);

  const selectors = [
    '.axb-validation__row',
    '.axb-operand__row',
    '.axb-between',
    '.axb-condition__children',
  ] as const;
  for (const selector of selectors) {
    await expect(page.locator(selector).first()).toBeVisible();
  }

  await page.locator('.sb-surface').evaluate((element) => {
    element.style.width = '280px';
  });
  for (const selector of selectors) {
    await expect
      .poll(() => trackCount(page, selector), `${selector} collapses inside a 280px host`)
      .toBe(1);
    const overflow = await page
      .locator(selector)
      .first()
      .evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(overflow, `${selector} does not overflow its narrow track`).toBeLessThanOrEqual(0);
  }
});
