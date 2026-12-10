import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import {
  control,
  goToStep,
  input,
  openFixture,
  openSettings,
  openStandaloneFixture,
  submit,
} from './journeys.js';

/**
 * **The failing-check journey, measured in a real browser.**
 *
 * jsdom resolves no cascade and lays out no box, so every claim here is a claim about pixels and
 * focus the served application actually paints: the danger ink a failure is stated in, the border
 * that appears on the control it belongs to, the paragraph beneath that control, where a summary
 * link moves the reader, and what a blocked wizard page refuses with.
 *
 * Nothing is mocked: the fixtures are the committed corpus, the messages are the artifact's own
 * catalogue, and the summary, the controls and the wizard are the shipped `@azx-pbc/axiom-web`
 * adapter rendered by the demo host.
 *
 * The final block runs against the reveal fixture (`/?fixture=reveal-focus`), whose controls are
 * painted by host `ControlComponents` slots that put the binding's id on a wrapper `<div>` the
 * browser cannot focus, the shape a consumer's own custom control paints. There a real browser
 * proves where focus lands: inside the wrapper past everything unfocusable, on the tab stop its
 * group holds, through a collapsed section, or back on the announcement itself when the first
 * failure holds nothing at all.
 */

/** The announcement the form paints above (or beside) its controls. */
function summary(page: Page): Locator {
  return page.locator('[data-error-summary]');
}

/** The semantic inks a status may paint with, resolved from the shipped tokens. */
async function inks(page: Page): Promise<{ readonly danger: string; readonly info: string }> {
  return page.evaluate(() => {
    // A throwaway element is how a custom property becomes the computed colour the browser
    // paints: `getPropertyValue` on the root returns the authored token, not its used value.
    const swatch = document.createElement('span');
    document.body.append(swatch);
    const resolve = (name: string): string => {
      swatch.style.color = `var(${name})`;
      return getComputedStyle(swatch).color;
    };
    const danger = resolve('--ax-danger');
    const info = resolve('--ax-info');
    swatch.remove();
    return { danger, info };
  });
}

/** One control's own painted answer: its invalid state, ink, border and inline failure. */
async function paintedControl(
  wrapper: Locator,
  selector = 'input',
): Promise<{
  readonly invalid: string | null;
  readonly borderColor: string;
  readonly borderWidth: string;
  readonly inlineStartBorderColor: string;
  readonly inlineStartBorderWidth: string;
  readonly error: string | null;
  readonly errorColor: string | null;
  readonly errorFollowsControl: boolean;
}> {
  return wrapper.evaluate((field, controlSelector) => {
    // A running colour transition reports the frame between two states, and the claims here are
    // about the paint a reader settles on. Finishing them first measures the far side of it.
    for (const animation of field.ownerDocument.getAnimations()) {
      try {
        animation.finish();
      } catch {
        // An infinite animation has no end to jump to, and paints no colour this reads.
      }
    }
    const element = field.querySelector(controlSelector);
    if (element === null) throw new Error(`the field paints no ${controlSelector}`);
    const style = getComputedStyle(element);
    const error = field.querySelector('.ax-error');
    return {
      invalid: element.getAttribute('aria-invalid'),
      borderColor: style.borderTopColor,
      borderWidth: style.borderTopWidth,
      inlineStartBorderColor: style.borderInlineStartColor,
      inlineStartBorderWidth: style.borderInlineStartWidth,
      error: error?.textContent ?? null,
      errorColor: error === null ? null : getComputedStyle(error).color,
      // The failure is the control's own annotation, so it follows the control in the field
      // rather than sitting somewhere the reader has to hunt for.
      errorFollowsControl:
        error !== null &&
        (element.compareDocumentPosition(error) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    };
  }, selector);
}

test.describe('a failing field check', () => {
  test('is announced as an alert before the reader visits the control it names', async ({
    page,
  }) => {
    // This record starts from a held trim and 21 inch wheels the trim does not offer, so the
    // check has already decided against it while nobody has typed anything.
    await openFixture(page, 'car');
    const region = summary(page);
    await expect(region).toHaveAttribute('role', 'alert');
    await expect(region.locator('.ax-summary-title')).toHaveText('Check these answers');

    const item = region.getByRole('link', {
      name: 'The 21 inch wheels are held with a trim that does not offer them.',
    });
    await expect(item).toBeVisible();

    // The announcement names the control the failure is about and marks it, so the reader is
    // sent to the answer that needs changing rather than hunting for it.
    const wheels = control(page, 'f_wheels').locator('[data-summary-invalid]');
    await expect(wheels).toHaveCount(1);
    await expect(wheels).toHaveAttribute('aria-invalid', 'true');
    const { danger } = await inks(page);
    expect(
      (await paintedControl(control(page, 'f_wheels'), 'select, [role="listbox"]')).borderColor,
    ).toBe(danger);
    await item.click();
    await expect(wheels).toBeFocused();
  });

  test('is announced as a red alert that names the field and check and moves focus', async ({
    page,
  }) => {
    await openFixture(page, 'signup');
    const { danger, info } = await inks(page);
    // The two semantic inks are distinct: a failure that painted in the information colour would
    // state the opposite of what it means.
    expect(danger).not.toBe(info);

    await input(page, 'f_email').fill('not-an-email');

    const region = summary(page);
    await expect(region).toHaveAttribute('role', 'alert');
    await expect(region).toHaveAttribute('aria-live', 'assertive');
    await expect(region.locator('.ax-summary-title')).toHaveText('Check these answers');
    const item = region.getByRole('link', {
      name: 'Email address: Enter an email address like name@example.com.',
    });
    await expect(item).toBeVisible();

    // The region and its link carry danger ink, never the information blue of a handoff.
    const painted = await region.evaluate((element) => {
      const style = getComputedStyle(element);
      const link = element.querySelector('a');
      return {
        borderWidth: style.borderInlineStartWidth,
        borderStyle: style.borderInlineStartStyle,
        borderColor: style.borderInlineStartColor,
        linkColor: link === null ? null : getComputedStyle(link).color,
      };
    });
    expect(painted.borderStyle).toBe('solid');
    expect(Number.parseFloat(painted.borderWidth)).toBeGreaterThan(0);
    expect(painted.borderColor).toBe(danger);
    expect(painted.linkColor).toBe(danger);

    await item.click();
    await expect(input(page, 'f_email')).toBeFocused();
  });

  test('marks its control invalid in red and clears when the value is corrected', async ({
    page,
  }) => {
    await openFixture(page, 'signup');
    const { danger } = await inks(page);
    const email = input(page, 'f_email');

    await email.fill('not-an-email');

    const failing = await paintedControl(control(page, 'f_email'));
    expect(failing.invalid).toBe('true');
    expect(Number.parseFloat(failing.borderWidth)).toBeGreaterThan(0);
    expect(failing.borderColor).toBe(danger);
    expect(failing.error).toBe('Enter an email address like name@example.com.');
    expect(failing.errorColor).toBe(danger);
    expect(failing.errorFollowsControl).toBe(true);
    await expect(control(page, 'f_email')).toHaveAttribute('data-invalid', '');

    // A corrected value clears the announcement and the control's own state on the same edit,
    // so a reader who fixed the answer is not left reading the failure they answered.
    await email.fill('ada@example.com');
    await expect(control(page, 'f_email').locator('.ax-error')).toHaveCount(0);
    await expect(email).toHaveAttribute('aria-invalid', 'false');
    await expect(control(page, 'f_email')).not.toHaveAttribute('data-invalid', '');
    await expect(summary(page)).toHaveCount(0);
  });

  test('treats a non-blocking warning as a note rather than a refusal', async ({ page }) => {
    await openFixture(page, 'signup');
    const { danger } = await inks(page);

    await input(page, 'f_phone').fill('123');

    // The warning is stated in the same danger ink a failure uses, beside the control it is
    // about, but it neither marks the control invalid nor refuses the record.
    const warning = control(page, 'f_phone').locator('.ax-error');
    await expect(warning).toHaveText('This is not an international mobile number.');
    expect(await warning.evaluate((element) => getComputedStyle(element).color)).toBe(danger);
    await expect(input(page, 'f_phone')).toHaveAttribute('aria-invalid', 'false');
    await expect(summary(page)).toHaveCount(0);
  });
});

test.describe('a failure inside a group', () => {
  test('is announced once and its link lands on the group, not on one of its options', async ({
    page,
  }) => {
    await openFixture(page, 'bug-report');
    await goToStep(page, 'Where');
    const platforms = control(page, 'f_environment');
    const group = platforms.locator('fieldset');
    const boxes = group.locator('input[type="checkbox"]');
    expect(await boxes.count()).toBeGreaterThan(1);
    await expect(group).toHaveAttribute('aria-invalid', 'false');

    for (const box of await boxes.all()) {
      if (await box.isChecked()) await box.uncheck();
    }

    // One failure, stated once, in the host's own words for a record that declares its count.
    const message = 'Platforms affected needs at least 1 entry. It has 0 entries.';
    const item = summary(page).getByRole('link', { name: message });
    await expect(summary(page)).toHaveAttribute('role', 'alert');
    await expect(item).toBeVisible();
    await expect(summary(page).locator('li')).toHaveCount(1);
    // The announcement marks the group it names, and it marks nothing inside it: singling out an
    // option would tell a reader that exactly that answer is wrong while the group is what failed.
    await expect(group).toHaveAttribute('data-summary-invalid', '');
    await expect(group).toHaveAttribute('aria-invalid', 'true');
    const { danger } = await inks(page);
    const failing = await paintedControl(platforms, 'fieldset');
    expect(failing.inlineStartBorderColor).toBe(danger);
    expect(Number.parseFloat(failing.inlineStartBorderWidth)).toBeGreaterThan(0);
    expect(failing.error).toBe(message);
    expect(failing.errorColor).toBe(danger);
    expect(failing.errorFollowsControl).toBe(true);
    for (const box of await boxes.all()) {
      await expect(box).not.toHaveAttribute('data-summary-invalid', '');
    }

    await item.click();
    await expect(group).toBeFocused();

    // Answering the group clears the announcement and the group's mark together.
    await boxes.first().check();
    await expect(summary(page)).toHaveCount(0);
    await expect(group).toHaveAttribute('aria-invalid', 'false');
    await expect(group).not.toHaveAttribute('data-summary-invalid', '');
  });
});

test.describe('a failure inside a repeating record', () => {
  test('is announced with its message and its link lands on that row control', async ({ page }) => {
    await openFixture(page, 'quote-lines');
    await goToStep(page, 'Lines');
    const { danger } = await inks(page);

    const row = page.locator('[data-records="f_lines"] [data-row="L1"]');
    const rowField = row.locator('[data-binding="f_line_description"]');
    const description = rowField.locator('input');
    await description.fill('');

    const failing = await paintedControl(rowField);
    expect(failing.invalid).toBe('true');
    expect(failing.borderColor).toBe(danger);
    expect(failing.error).toBe('Every line needs a description.');
    expect(failing.errorColor).toBe(danger);
    expect(failing.errorFollowsControl).toBe(true);

    const item = summary(page).getByRole('link', { name: 'Every line needs a description.' });
    await expect(item).toBeVisible();
    await item.click();
    await expect(description).toBeFocused();

    // Repairing the row clears the announcement and the row's own mark.
    await description.fill('Survey');
    await expect(rowField.locator('.ax-error')).toHaveCount(0);
    await expect(description).toHaveAttribute('aria-invalid', 'false');
    await expect(summary(page)).toHaveCount(0);
  });
});

test.describe('a failure on a wizard page', () => {
  test('states the page problem, refuses Next with visible feedback, and focuses the summary', async ({
    page,
  }) => {
    await openFixture(page, 'quote-lines');
    const reference = input(page, 'f_quote_ref');
    await reference.fill('');

    await expect(control(page, 'f_quote_ref')).toContainText('The quote reference is required.');
    const pageMark = page.locator('[data-stepper-step="step_reference"]');
    await expect(pageMark).toHaveAttribute('data-checkpoint-problems', /^[1-9]\d*$/u);
    await expect(pageMark).toContainText('problem to fix');
    await expect(summary(page)).toContainText('The quote reference is required.');

    // Next is offered so the press is a stated refusal rather than a control that does nothing:
    // the reason appears in text, and focus moves to the announcement that names the failure.
    const next = page.locator('[data-wizard-next]');
    await expect(next).toHaveAttribute('data-step-can-advance', 'false');
    await next.click();
    await expect(page.locator('#step-next-reason')).toBeVisible();
    await expect(page.locator('#step-next-reason')).not.toBeEmpty();
    await expect(summary(page)).toBeFocused();

    // The same page advances the moment its requirement is answered, and the announcement goes
    // with it.
    await reference.fill('Q-1042');
    await expect(next).toHaveAttribute('data-step-can-advance', 'true');
    await expect(summary(page)).toHaveCount(0);
    await next.click();
    await expect(page.locator('[data-step="step_lines"]')).toBeVisible();
  });
});

test.describe('a failure under a right-to-left locale', () => {
  test('keeps the summary against its logical start edge and states the localized message', async ({
    page,
  }) => {
    await openFixture(page, 'signup');
    await openSettings(page);
    await page
      .getByRole('navigation', { name: 'Language' })
      .getByRole('button', { name: 'ar' })
      .click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

    await input(page, 'f_email').fill('not-an-email');

    // The artifact's Arabic sentence, with no English left behind in the announcement.
    const region = summary(page);
    await expect(region.locator('.ax-summary-title')).toHaveText('يرجى مراجعة النموذج');
    await expect(region).toContainText('أدخل عنوان بريد إلكتروني مثل name@example.com.');
    await expect(region).not.toContainText('Enter an email address');
    await expect(region).not.toContainText('Check these answers');

    const edge = await region.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        borderStart: style.borderInlineStartWidth,
        borderEnd: style.borderInlineEndWidth,
        paddingStart: style.paddingInlineStart,
        paddingLeft: style.paddingLeft,
        paddingRight: style.paddingRight,
      };
    });
    expect(edge.borderStart).toBe('2px');
    expect(edge.borderEnd).toBe('0px');
    expect(Number.parseFloat(edge.paddingStart)).toBeGreaterThan(0);
    // Logical padding follows the sentence: in a right-to-left page the inline start edge is the
    // physical right one, so the text stands off the danger rule instead of colliding with it.
    expect(edge.paddingRight).toBe(edge.paddingStart);
    expect(edge.paddingLeft).toBe('0px');

    // The control's own failure is localized on the same edit.
    await expect(control(page, 'f_email').locator('.ax-error')).toHaveText(
      'أدخل عنوان بريد إلكتروني مثل name@example.com.',
    );
  });
});

test.describe('a failure inside a host wrapper that cannot take focus', () => {
  test('sends the reader past everything the browser cannot focus to the control the wrapper holds', async ({
    page,
  }) => {
    await openStandaloneFixture(page, 'reveal-focus');
    const destination = control(page, 'f_brief').getByRole('textbox', { name: /Visit brief/u });
    const item = summary(page).getByRole('link', { name: /Visit brief/u });
    await expect(item).toBeVisible();
    await item.click();
    // The wrapper paints one sibling per rule focus has to agree with the browser on: a disabled
    // control, a [hidden] branch, a display: none branch, a visibility: hidden entry, an inert
    // subtree, an aria-hidden subtree and a disabled fieldset all stand between the wrapper and
    // its entry, and the closed disclosure's own content would too. Negative tab stops on the
    // disclosure and its summary leave the entry as the first tabbable destination without
    // hiding the disclosure's content from the check.
    await expect(destination).toBeFocused();
  });

  test('lands on the tab stop the group holds rather than an earlier programmatically focusable sibling', async ({
    page,
  }) => {
    await openStandaloneFixture(page, 'reveal-focus');
    const radio = control(page, 'f_channel').getByRole('radio', { name: 'By phone' });
    const item = summary(page).getByRole('link', { name: /Contact channel/u });
    await expect(item).toBeVisible();
    await item.click();
    await expect(radio).toBeFocused();
  });

  test('expands a collapsed section to reach a failure inside it', async ({ page }) => {
    await openStandaloneFixture(page, 'reveal-focus');
    const destination = control(page, 'f_notes').getByRole('textbox', { name: /Site notes/u });
    // The toggle is found by the section it belongs to: its own label flips between Show and
    // Hide as it expands, and its failure count rides along.
    const section = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Site notes' }) });
    const toggle = section.getByRole('button');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const item = summary(page).getByRole('link', { name: /Site notes/u });
    await expect(item).toBeVisible();
    await item.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(destination).toBeFocused();
  });

  test('lands on the announcement itself when the first failure holds nothing to focus', async ({
    page,
  }) => {
    await openStandaloneFixture(page, 'reveal-focus');
    await submit(page);
    // The first summary target is a plain reference wrapper whose slot paints no control at
    // all; a refusal that cannot move the reader to it still lands on the announcement rather
    // than skipping ahead to the next field.
    await expect(summary(page)).toBeFocused();
  });
});
