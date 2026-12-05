import { expect, test } from '@playwright/test';
import { openFixture } from './journeys.js';

/**
 * **Measured geometry, not a screenshot assertion.**
 *
 * The integer stepper is one row, one border and one focus ring. jsdom cannot lay a box out, so
 * the same claim is measured here: the three cells share a baseline and a height, the group is
 * exactly one control tall, and the group does not wrap at a phone width. The screenshot beside
 * the numbers is evidence for a reader, not the assertion.
 */
interface Cell {
  readonly tag: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

test('the integer stepper is one row of three cells', async ({ page }) => {
  await openFixture(page, 'signup');
  const wrapper = page.locator('[data-binding="f_visits"]');
  const group = wrapper.locator('.ax-stepper');
  await expect(group).toBeVisible();

  const cells: readonly Cell[] = await group.locator(':scope > *').evaluateAll((elements) =>
    elements.map((element) => {
      const rect = element.getBoundingClientRect();
      return {
        tag: element.tagName.toLowerCase(),
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      };
    }),
  );
  expect(cells.map((cell) => cell.tag).join(',')).toBe('button,input,button');

  const [first, middle, last] = cells;
  if (first === undefined || middle === undefined || last === undefined) {
    throw new Error('the stepper did not paint all three cells');
  }
  // One row: every cell starts on the same y, within a sub-pixel.
  expect(Math.abs(first.y - middle.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(last.y - middle.y)).toBeLessThanOrEqual(1);
  // One height: the group is exactly one control tall and no cell is short of it.
  expect(Math.abs(first.height - middle.height)).toBeLessThanOrEqual(1);
  expect(Math.abs(last.height - middle.height)).toBeLessThanOrEqual(1);
  expect(first.width).toBeGreaterThanOrEqual(32);
  expect(first.width).toBeLessThanOrEqual(44);
  const groupBox = await group.boundingBox();
  expect(groupBox?.height).toBeCloseTo(middle.height, 0);
  // No gaps: the three cells are contiguous across the group.
  expect(first.x + first.width).toBeCloseTo(middle.x, 0);
  expect(middle.x + middle.width).toBeCloseTo(last.x, 0);

  // The accessible names carry the field label.
  await expect(group.locator('button').first()).toHaveAttribute(
    'aria-label',
    'Decrease Visits per year',
  );
  await expect(group.locator('button').last()).toHaveAttribute(
    'aria-label',
    'Increase Visits per year',
  );

  // At a phone width the group stays one row; it never stacks.
  await page.setViewportSize({ width: 390, height: 844 });
  const phoneCells = await group.locator(':scope > *').evaluateAll((elements) =>
    elements.map((element) => {
      const rect = element.getBoundingClientRect();
      return { y: rect.y, height: rect.height };
    }),
  );
  const [phoneFirst, phoneMiddle, phoneLast] = phoneCells;
  if (phoneFirst === undefined || phoneMiddle === undefined || phoneLast === undefined) {
    throw new Error('the phone stepper lost a cell');
  }
  expect(Math.abs(phoneFirst.y - phoneMiddle.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(phoneLast.y - phoneMiddle.y)).toBeLessThanOrEqual(1);

  // The numbers, printed for the run record.
  console.log(
    `stepper geometry: ${cells
      .map(
        (cell) =>
          `${cell.tag} x=${cell.x.toFixed(1)} y=${cell.y.toFixed(1)} w=${cell.width.toFixed(1)} h=${cell.height.toFixed(1)}`,
      )
      .join(' | ')}`,
  );
  await wrapper.scrollIntoViewIfNeeded();
  await wrapper.screenshot({ path: 'test-results/stepper-signup.png' });
});

test('the integer stepper paints one focus ring around the group', async ({ page }) => {
  await openFixture(page, 'signup');
  const group = page.locator('[data-binding="f_visits"] .ax-stepper');
  await expect(group).toBeVisible();

  await group.locator('input').focus();
  const rings = await group.evaluate((element) => {
    const input = element.querySelector('input');
    if (input === null) throw new Error('the stepper has no input');
    const outlineOf = (node: Element) => {
      const style = getComputedStyle(node);
      return { outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth };
    };
    return { group: outlineOf(element), input: outlineOf(input) };
  });

  // The group owns the ring: the catch-all focus rule no longer outranks the component's own
  // suppression, so the offset ring the input used to paint inside the group is gone.
  expect(rings.group.outlineStyle).toBe('solid');
  expect(rings.group.outlineWidth).not.toBe('0px');
  expect(rings.input.outlineStyle).toBe('none');
});

test('the integer stepper paints no second ring on a focused step button', async ({ page }) => {
  await openFixture(page, 'signup');
  const group = page.locator('[data-binding="f_visits"] .ax-stepper');
  const increase = group.getByRole('button', { name: 'Increase Visits per year' });
  await expect(increase).toBeEnabled();

  // Keyboard focus is the path that matches :focus-visible; a programmatic focus alone would
  // make this assertion pass without exercising the rule a reader reaches with Tab.
  await group.locator('input').focus();
  await page.keyboard.press('Tab');
  await expect(increase).toBeFocused();

  const rings = await group.evaluate((element) => {
    const button = element.querySelector('button:last-child');
    if (button === null) throw new Error('the stepper has no increase button');
    return {
      group: getComputedStyle(element).outlineStyle,
      button: getComputedStyle(button).outlineStyle,
    };
  });
  expect(rings.group).toBe('solid');
  expect(rings.button).toBe('none');
});
