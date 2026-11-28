import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { enterFixture, openFixture } from './journeys.js';

/**
 * **The three configurators, driven as a browser user drives them.**
 *
 * Each route proves the same four things over its own document: an unavailable option can be
 * inspected and selected, the confirmation states the reason and what committing would move,
 * accepting a change set writes it atomically, and declining writes nothing and repaints the
 * control to the value the record still holds. The laptop route also walks its scenario matrix
 * — the ZIP-derived rate and total, the two refusals, the undetermined carrier methods and the
 * mid-checkout state change — and the persistence proof at the end covers the autosave path.
 */

const DIALOG = '[data-configurator-dialog]';
const STATUS = '[data-configurator]';
const READINESS = '[data-readiness]';

/**
 * One value the page paints, in whichever affordance the layout gives it.
 *
 * A field the layout places is a control or a read-only `<output>` at its own binding; a field a
 * summary card lists is a term and its definition. Both are the document's own value, so the
 * assertion names the field and the page states the text.
 */
function readout(page: Page, fieldId: string): Locator {
  const bound = page.locator(`[data-binding="${fieldId}"] output, [data-binding="${fieldId}"] dd`);
  return bound.first();
}

/** The value a summary card paints under one of its labels. */
function cardValue(page: Page, label: string): Locator {
  return page
    .locator('[data-summary] dl > div')
    .filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`, 'u') }) })
    .locator('dd');
}

/**
 * Chooses one value from a binding, through whichever affordance the record calls for.
 *
 * A field whose domain has a refused or undecided code is painted as the choice list; the same
 * field with every code available is the declared `<select>`. The reader chooses the same value
 * either way, so the journey names the value and lets the adapter decide the widget.
 */
async function choose(page: Page, fieldId: string, label: string): Promise<void> {
  const select = page.locator(`[data-binding="${fieldId}"] select`);
  if ((await select.count()) > 0) {
    await select.selectOption({ label });
    return;
  }
  // An unavailable option is deliberately focusable and pressable and carries `aria-disabled`
  // rather than the `disabled` attribute, so the press reaches the session's own policy. The
  // force skips Playwright's aria-disabled refusal, not the element's own handlers.
  await option(page, fieldId, label).click({ force: true });
}

/** A choice-list option, by the bound field and the label it paints. */
function option(page: Page, fieldId: string, label: string): Locator {
  return page
    .locator(`[data-binding="${fieldId}"] [role="option"]`)
    .filter({ hasText: new RegExp(`^${label}`, 'u') });
}

/**
 * Asserts which value a choice binding paints.
 *
 * A field with any refused option is a choice list; one with no refused option is the declared
 * `<select>`. The same claim is made against whichever affordance the record currently calls for,
 * so a change set that repairs the last refusal does not silently change what is asserted.
 */
async function expectChosen(page: Page, fieldId: string, label: string): Promise<void> {
  const list = page.locator(`[data-binding="${fieldId}"] [role="option"]`);
  if ((await list.count()) > 0) {
    await expect(list.filter({ hasText: new RegExp(`^${label}`, 'u') })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    return;
  }
  await expect(page.locator(`[data-binding="${fieldId}"] select option:checked`)).toContainText(
    label,
  );
}

/** Walks the wizard forward with the host's own Next action. */
async function next(page: Page): Promise<void> {
  await page.locator('[data-wizard-next]').click();
}

/** Opens one fixture and waits for the painted form and the readiness summary. */
async function openConfigurator(page: Page, name: string): Promise<void> {
  await openFixture(page, name);
  await expect(page.locator('[data-render-tree]')).toBeVisible();
  await expect(page.locator(READINESS)).toBeVisible();
}

test.describe('the laptop configurator', () => {
  test('states the California rate, the tax on the subtotal and the total', async ({ page }) => {
    await openConfigurator(page, 'laptop');
    await next(page);
    await expect(cardValue(page, 'Illustrative tax rate')).toHaveText('0.0725');
    await expect(cardValue(page, 'Subtotal')).toHaveText('$1,448.00');
    await expect(cardValue(page, 'Shipping cost')).toHaveText('$0.00');
    await expect(cardValue(page, 'Tax on the subtotal')).toHaveText('$104.98');
    await expect(cardValue(page, 'Total')).toHaveText('$1,552.98');
    await expect(page.locator(READINESS)).toHaveAttribute('data-readiness', 'SUBMIT');
  });

  test('recomputes the tax and the total for Texas, with the expedited fee', async ({ page }) => {
    await openConfigurator(page, 'laptop');
    await next(page);
    await page.locator('[data-binding="f_state"] select').selectOption({ label: 'Texas' });
    await page.locator('[data-binding="f_zip"] input').fill('78701');
    await choose(page, 'f_shipping', 'Expedited');

    await expect(cardValue(page, 'Illustrative tax rate')).toHaveText('0.0825');
    await expect(cardValue(page, 'Shipping cost')).toHaveText('$25.00');
    // Tax is charged on the subtotal only: the shipping fee is not in the taxable base.
    await expect(cardValue(page, 'Tax on the subtotal')).toHaveText('$119.46');
    await expect(cardValue(page, 'Total')).toHaveText('$1,592.46');
  });

  test('reads a zero rate as a rate, not as a missing table row', async ({ page }) => {
    await openConfigurator(page, 'laptop');
    await next(page);
    await page.locator('[data-binding="f_state"] select').selectOption({ label: 'Oregon' });
    await page.locator('[data-binding="f_zip"] input').fill('97201');
    await expect(cardValue(page, 'Illustrative tax rate')).toHaveText('0');
    await expect(cardValue(page, 'Tax on the subtotal')).toHaveText('$0.00');
    await expect(cardValue(page, 'Total')).toHaveText('$1,448.00');
    await expect(page.locator(READINESS)).toHaveAttribute('data-readiness', 'SUBMIT');
    await expect(page.locator(STATUS)).toContainText('Nothing blocks a submission');
  });

  test('names an unknown ZIP and never paints a zero-tax total', async ({ page }) => {
    await openConfigurator(page, 'laptop');
    await next(page);
    await page.locator('[data-binding="f_zip"] input').fill('00000');
    await expect(page.locator(STATUS)).toContainText('no row for ZIP code 00000');
    // The rate and the total are undecided, so the readouts state a dash rather than a zero.
    await expect(cardValue(page, 'Illustrative tax rate')).toHaveText('—');
    await expect(cardValue(page, 'Tax on the subtotal')).toHaveText('—');
    await expect(cardValue(page, 'Total')).toHaveText('—');
    await expect(page.locator(READINESS)).toHaveAttribute('data-readiness', 'BLOCKED');
  });

  test('leaves both carrier methods undetermined while the missing required state blocks the record', async ({
    page,
  }) => {
    await openConfigurator(page, 'laptop');
    await next(page);
    // The placeholder entry is the no-choice answer: it writes `null` and leaves the two carrier
    // methods with nothing to decide against.
    await page
      .locator('[data-binding="f_state"] select')
      .selectOption({ label: 'Choose an option…' });

    // Each carrier is undetermined with cause unknown, and neither is refused, so neither is
    // painted as unavailable. The held method is the one the summary lists as an open question.
    await expect(
      page.locator('[data-binding="f_shipping"] [data-option-state="undetermined"]'),
    ).toHaveCount(2);
    await expect(
      page.locator('[data-binding="f_shipping"] [data-option-state="unavailable"]'),
    ).toHaveCount(0);
    await expect(page.locator(STATUS)).toContainText('Standard');
    await expect(page.locator(STATUS)).toContainText('cannot decide this check yet');
    // The state requirement is what blocks the record; the availability answer adds no failure.
    await expect(page.locator(READINESS)).toHaveAttribute('data-readiness', 'BLOCKED');
    await expect(page.locator(STATUS)).toContainText('Choose the state this is delivered to.');
  });

  test('refuses the held carrier method in Hawaii and clears it with pickup', async ({ page }) => {
    await openConfigurator(page, 'laptop');
    await next(page);
    await page.locator('[data-binding="f_zip"] input').fill('96813');

    // Choosing a state that refuses the held carrier stages the write: nothing is committed
    // until the reader answers, and the dialog states the reason with the alternative.
    await page.locator('[data-binding="f_state"] select').selectOption({ label: 'Hawaii' });
    await expect(page.locator(DIALOG)).toBeVisible();
    await expect(page.locator(`${DIALOG} [data-configurator-reason]`)).toContainText(
      'We do not ship this configuration to Hawaii or Alaska',
    );
    await page.locator(`${DIALOG} [data-configurator-alternative="suggest.pickup"]`).click();
    // The alternative is applied over the change set it repairs, so one commit states both answers
    // the reader chose and the values that commit recomputes from them.
    // The effect states both answers the commit writes: the state the reader chose and the
    // method the alternative chose, in the wire spelling the record holds.
    const writes = page.locator(`${DIALOG} [data-configurator-writes]`);
    await expect(writes).toContainText('State');
    await expect(writes).toContainText('HI');
    await expect(writes).toContainText('Shipping');
    await expect(writes).toContainText('Pick up in store');
    await page.locator(`${DIALOG} [data-configurator-apply]`).click();

    // One change set committed the state and cleared the carrier refusal with it.
    await expect(page.locator(DIALOG)).toHaveCount(0);
    await expect(page.locator(READINESS)).toHaveAttribute('data-readiness', 'SUBMIT');
    await expect(page.locator('[data-binding="f_state"] select')).toHaveValue(/.+/u);
    await expect(page.locator('[data-binding="f_state"] select option:checked')).toContainText(
      'Hawaii',
    );
    await expectChosen(page, 'f_shipping', 'Pick up in store');
    // Hawaii's own rate (4.5 percent on the 968 prefix) is what the total now carries.
    await expect(cardValue(page, 'Shipping cost')).toHaveText('$0.00');
    await expect(cardValue(page, 'Total')).toHaveText('$1,513.16');
  });

  test('refuses an expedited method held for Alaska', async ({ page }) => {
    await openConfigurator(page, 'laptop');
    await next(page);
    await page.locator('[data-binding="f_zip"] input').fill('99501');
    // The method is chosen on the mainland first, so moving the order to Alaska is the change
    // that makes it unavailable, and the reader confirms that change.
    await choose(page, 'f_shipping', 'Expedited');
    await page.locator('[data-binding="f_state"] select').selectOption({ label: 'Alaska' });
    await expect(page.locator(`${DIALOG} [data-configurator-reason]`)).toContainText(
      'Expedited freight does not serve Hawaii or Alaska',
    );
    await page.locator(`${DIALOG} [data-configurator-apply]`).click();

    // The value is retained and refused, and the shipping rule fails beside it.
    await expect(option(page, 'f_shipping', 'Expedited')).toHaveAttribute(
      'data-option-state',
      'unavailable',
    );
    await expect(option(page, 'f_shipping', 'Expedited')).toHaveAttribute('aria-selected', 'true');
    await expect(option(page, 'f_shipping', 'Expedited')).toContainText(
      'Expedited freight does not serve Hawaii or Alaska',
    );
    await expect(page.locator(STATUS)).toContainText('A carrier method is held for a state');
    await expect(page.locator(READINESS)).toHaveAttribute('data-readiness', 'BLOCKED');
  });

  test('Escape declines the dialog and returns focus to the refused option', async ({ page }) => {
    await openConfigurator(page, 'laptop');
    const refused = option(page, 'f_ram', '128 GB');
    await refused.focus();
    await page.keyboard.press('Enter');

    await expect(page.locator(DIALOG)).toBeVisible();
    await expect(page.locator('[data-configurator-title]')).toBeFocused();
    await page.keyboard.press('Escape');

    await expect(page.locator(DIALOG)).toHaveCount(0);
    await expect(refused).toBeFocused();
    await expect(refused).toHaveAttribute('aria-selected', 'false');
  });

  test('Back returns to the staged write with focus inside the dialog', async ({ page }) => {
    await openConfigurator(page, 'laptop');
    await choose(page, 'f_ram', '128 GB');
    await page.locator(`${DIALOG} [data-configurator-alternative="suggest.cpu_40"]`).click();
    await page.locator(`${DIALOG} [data-configurator-back]`).click();

    await expect(page.locator(DIALOG)).toHaveAttribute('data-configurator-dialog', 'staged');
    await expect(page.locator('[data-configurator-title]')).toBeFocused();
  });

  test('accepting an alternative moves focus to the replacement memory control', async ({
    page,
  }) => {
    await openConfigurator(page, 'laptop');
    const refused = option(page, 'f_ram', '128 GB');
    await refused.focus();
    await page.keyboard.press('Enter');
    await page.locator(`${DIALOG} [data-configurator-alternative="suggest.cpu_40"]`).click();
    await page.locator(`${DIALOG} [data-configurator-apply]`).click();

    const replacement = page.locator('[data-binding="f_ram"] select');
    await expect(replacement).toBeVisible();
    await expect(replacement).toBeFocused();
    await expect(replacement).toHaveValue('128');
  });

  test('declines 128 GB and repaints the memory the record holds', async ({ page }) => {
    await openConfigurator(page, 'laptop');
    await choose(page, 'f_ram', '128 GB');

    await expect(page.locator(DIALOG)).toBeVisible();
    await expect(page.locator(`${DIALOG} [data-configurator-reason]`)).toContainText(
      '128 GB is fitted only with the 40 core processor',
    );
    // The change set states what committing it would move: the price it recomputes.
    await expect(page.locator(`${DIALOG} [data-configurator-computations]`)).toContainText(
      'Subtotal',
    );

    await page.locator(`${DIALOG} [data-configurator-decline]`).click();
    await expect(page.locator(DIALOG)).toHaveCount(0);
    // Declining commits nothing: the control paints the value the record still holds, and no
    // blocker was added.
    await expectChosen(page, 'f_ram', '16 GB');
    await expect(page.locator(STATUS)).not.toContainText('128 GB is fitted only');
    await expect(page.locator(READINESS)).toHaveAttribute('data-readiness', 'SUBMIT');
  });

  test('accepts the 40 core alternative and reprices the machine', async ({ page }) => {
    await openConfigurator(page, 'laptop');
    const subtotalBefore = await cardValue(page, 'Subtotal').innerText();
    await choose(page, 'f_ram', '128 GB');
    await expect(page.locator(DIALOG)).toBeVisible();
    await page.locator(`${DIALOG} [data-configurator-alternative="suggest.cpu_40"]`).click();

    // The alternative's own change set is stated before it is applied.
    await expect(page.locator(`${DIALOG} [data-computed="f_subtotal"]`)).toBeVisible();
    await page.locator(`${DIALOG} [data-configurator-apply]`).click();

    await expect(page.locator(DIALOG)).toHaveCount(0);
    // The alternative repairs the selection: the 128 GB the reader asked for is kept, and the
    // processor it needs is the write the alternative makes.
    await expectChosen(page, 'f_cpu', '40 core');
    await expectChosen(page, 'f_ram', '128 GB');
    await expect(cardValue(page, 'Subtotal')).not.toHaveText(subtotalBefore);
    await expect(page.locator(READINESS)).toHaveAttribute('data-readiness', 'SUBMIT');
  });

  test('reports the mid-checkout change and clears both with pickup', async ({ page }) => {
    await openConfigurator(page, 'laptop');
    await next(page);
    await choose(page, 'f_shipping', 'Expedited');
    await expect(cardValue(page, 'Total')).toHaveText('$1,577.98');

    // The state moves after the method was chosen. The value is retained and both the
    // availability answer and the shipping rule state it.
    await page.locator('[data-binding="f_state"] select').selectOption({ label: 'Hawaii' });
    await expect(page.locator(DIALOG)).toBeVisible();

    // Declining this mid-checkout change leaves both the mainland state and its committed total.
    await page.locator(`${DIALOG} [data-configurator-decline]`).click();
    await expect(page.locator('[data-binding="f_state"] select option:checked')).toContainText(
      'California',
    );
    await expect(cardValue(page, 'Total')).toHaveText('$1,577.98');
    await expect(page.locator(READINESS)).toHaveAttribute('data-readiness', 'SUBMIT');

    await page.locator('[data-binding="f_state"] select').selectOption({ label: 'Hawaii' });
    // The state change is itself a change set that adds an alternative, so the reader confirms
    // it; keeping the answer commits the new state with the carrier it refuses.
    await page.locator(`${DIALOG} [data-configurator-apply]`).click();
    await expect(page.locator(DIALOG)).toHaveCount(0);
    await expect(page.locator(READINESS)).toHaveAttribute('data-readiness', 'BLOCKED');
    await expect(option(page, 'f_shipping', 'Expedited')).toHaveAttribute(
      'data-option-state',
      'unavailable',
    );
    await expect(option(page, 'f_shipping', 'Expedited')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator(STATUS)).toContainText('A carrier method is held for a state');

    // Both the availability refusal and the rule offer the same repair; either press stages it.
    await page
      .locator(`${STATUS} [data-configurator-alternative="suggest.pickup"]`)
      .first()
      .click();
    await expect(page.locator(`${DIALOG} [data-configurator-effect]`)).toContainText(
      'Shipping cost',
    );
    await page.locator(`${DIALOG} [data-configurator-apply]`).click();
    await expect(page.locator(READINESS)).toHaveAttribute('data-readiness', 'SUBMIT');
    await expect(page.locator(STATUS)).toContainText('Nothing blocks a submission');
    await expect(cardValue(page, 'Total')).toHaveText('$1,552.98');
  });
});

test.describe('the car configurator', () => {
  test('stages the refused wheels and accepts the Sport trim', async ({ page }) => {
    await openConfigurator(page, 'car');
    await expect(readout(page, 'f_price')).toHaveText('$38,500.00');

    // Choosing the offered 19 inch wheels clears the refusal and commits.
    await choose(page, 'f_wheels', '19 inch');
    await expect(page.locator(DIALOG)).toHaveCount(0);
    await expect(readout(page, 'f_price')).toHaveText('$36,000.00');

    // Choosing the refused wheels stages the write instead of committing it.
    await choose(page, 'f_wheels', '21 inch');
    await expect(page.locator(DIALOG)).toBeVisible();
    await expect(page.locator(`${DIALOG} [data-configurator-reason]`)).toContainText(
      'The 21 inch wheels are fitted only to the Sport trim.',
    );
    await page.locator(`${DIALOG} [data-configurator-alternative="suggest.trim_sport"]`).click();
    await expect(page.locator(`${DIALOG} [data-computed="f_price"]`)).toContainText('$44,500.00');
    await page.locator(`${DIALOG} [data-configurator-apply]`).click();

    await expect(page.locator(DIALOG)).toHaveCount(0);
    await expectChosen(page, 'f_trim', 'Sport');
    await expectChosen(page, 'f_wheels', '21 inch');
    // No offered wheel is refused once the Sport trim holds, so no entry states an answer.
    await expect(page.locator('[data-binding="f_wheels"] [data-option-state]')).toHaveCount(0);
    await expect(readout(page, 'f_price')).toHaveText('$44,500.00');
    await expect(page.locator(READINESS)).toHaveAttribute('data-readiness', 'SUBMIT');
  });

  test('declines the refusal and repaints the committed wheels', async ({ page }) => {
    await openConfigurator(page, 'car');
    await choose(page, 'f_wheels', '19 inch');
    await choose(page, 'f_wheels', '21 inch');
    await expect(page.locator(DIALOG)).toBeVisible();
    await page.locator(`${DIALOG} [data-configurator-decline]`).click();

    await expect(page.locator(DIALOG)).toHaveCount(0);
    await expectChosen(page, 'f_wheels', '19 inch');
    await expect(readout(page, 'f_price')).toHaveText('$36,000.00');
  });

  test('lets the reader change alternatives before applying the repair', async ({ page }) => {
    await openConfigurator(page, 'car');
    await choose(page, 'f_wheels', '19 inch');
    await choose(page, 'f_wheels', '21 inch');
    await page.locator(`${DIALOG} [data-configurator-alternative="suggest.trim_sport"]`).click();
    await expect(page.locator(`${DIALOG} [data-computed="f_price"]`)).toContainText('$44,500.00');

    // The alternatives remain live in the preview. Choosing another one must still repair the
    // staged 21 inch selection rather than becoming an unrelated write behind its back.
    await page.locator(`${DIALOG} [data-configurator-alternative="suggest.wheels_19"]`).click();
    await page.locator(`${DIALOG} [data-configurator-apply]`).click();

    await expect(page.locator(DIALOG)).toHaveCount(0);
    await expectChosen(page, 'f_trim', 'Base');
    await expectChosen(page, 'f_wheels', '19 inch');
    await expect(readout(page, 'f_price')).toHaveText('$36,000.00');
    await expect(page.locator(READINESS)).toHaveAttribute('data-readiness', 'SUBMIT');
  });

  test('writes the wheels and the delivery note in one change set', async ({ page }) => {
    await openConfigurator(page, 'car');
    // The failing rule's whole menu is on the readiness summary, so the two-field alternative is
    // reachable from the record that needs it without staging a selection first.
    await page
      .locator(`${STATUS} [data-configurator-alternative="suggest.dealer_fits_wheels"]`)
      .click();
    await expect(page.locator(`${DIALOG} [data-configurator-effect]`)).toContainText(
      'Please fit 19 inch wheels',
    );
    await page.locator(`${DIALOG} [data-configurator-apply]`).click();

    await expectChosen(page, 'f_wheels', '19 inch');
    await expect(page.locator('[data-binding="f_delivery_note"] textarea')).toHaveValue(
      'Please fit 19 inch wheels before delivery.',
    );
  });
});

test.describe('the home upgrade configurator', () => {
  test('states the row and array failures and clears the row it names', async ({ page }) => {
    await openConfigurator(page, 'home-upgrade');
    await expect(page.locator(STATUS)).toContainText(
      'One quoted work costs more than the grant covers',
    );
    await expect(page.locator(STATUS)).toContainText(
      'The quoted works do not include the heat pump installation',
    );
    // The means test is a server check: the device states the question instead of guessing.
    await expect(page.locator(STATUS)).toContainText('the server decides this check');

    await page.locator(`${STATUS} [data-configurator-alternative="suggest.remove_work"]`).click();
    await expect(page.locator(`${DIALOG} [data-blocker-change="cleared"]`)).toContainText(
      'One quoted work costs more than the grant covers',
    );
    await page.locator(`${DIALOG} [data-configurator-apply]`).click();
    await expect(page.locator(STATUS)).not.toContainText(
      'One quoted work costs more than the grant covers',
    );
    // The missing heat pump quote this record also carries is untouched, so the record is still
    // blocked: one change set clears exactly the failure it was offered for.
    await expect(page.locator(STATUS)).toContainText(
      'The quoted works do not include the heat pump installation',
    );
    await expect(page.locator(READINESS)).toHaveAttribute('data-readiness', 'BLOCKED');
  });

  test('refuses the grant for a gas boiler and clears it with the heating switch', async ({
    page,
  }) => {
    await openConfigurator(page, 'home-upgrade');
    await page.locator('[data-binding="f_heating"] select').selectOption({ label: 'Gas boiler' });

    // Declining repaints the committed heat pump and never creates the grant refusal.
    await expect(page.locator(DIALOG)).toBeVisible();
    await page.locator(`${DIALOG} [data-configurator-decline]`).click();
    await expect(page.locator('[data-binding="f_heating"] select')).toHaveValue('heat_pump');
    await expect(
      page
        .locator('[data-binding="f_subsidy"]')
        .getByRole('radio', { name: 'Claim the grant', exact: true }),
    ).toBeChecked();
    await expect(page.locator('[data-configurator-blocker="unavailableOption"]')).toHaveCount(0);

    await page.locator('[data-binding="f_heating"] select').selectOption({ label: 'Gas boiler' });
    // Choosing a boiler for a claimed grant is itself a change set that creates the refusal, so
    // the reader confirms it: the dialog states the reason the grant no longer applies.
    await expect(page.locator(`${DIALOG} [data-configurator-reason]`)).toContainText(
      'The grant is offered only for a heat pump',
    );
    await page.locator(`${DIALOG} [data-configurator-apply]`).click();
    await expect(page.locator(DIALOG)).toHaveCount(0);

    // The claimed grant is now refused, and the rule that asks for the heat pump offers the write
    // that changes the answer.
    await expect(page.locator(STATUS)).toContainText('The grant is offered only for a heat pump');
    await expect(page.locator(STATUS)).toContainText('The grant pays for a heat pump installation');
    await expect(option(page, 'f_subsidy', 'Claim the grant')).toHaveAttribute(
      'data-option-state',
      'unavailable',
    );

    await page
      .locator(`${STATUS} [data-configurator-alternative="suggest.heating_heat_pump"]`)
      .click();
    await expect(page.locator(`${DIALOG} [data-blocker-change="cleared"]`).first()).toBeVisible();
    await page.locator(`${DIALOG} [data-configurator-apply]`).click();

    await expect(page.locator('[data-binding="f_heating"] select option:checked')).toContainText(
      'Heat pump',
    );
    await expect(page.locator(STATUS)).not.toContainText(
      'The grant is offered only for a heat pump',
    );
    await expect(page.locator('[data-binding="f_subsidy"] [data-option-state]')).toHaveCount(0);
  });

  test('drops the grant and shows the subsidy and computed grant delta before applying', async ({
    page,
  }) => {
    await openConfigurator(page, 'home-upgrade');
    await page.locator('[data-binding="f_heating"] select').selectOption({ label: 'Gas boiler' });
    await page.locator(`${DIALOG} [data-configurator-alternative="suggest.drop_grant"]`).click();

    const writes = page.locator(`${DIALOG} [data-configurator-writes]`);
    await expect(writes).toContainText('Heating');
    await expect(writes).toContainText('Gas boiler');
    await expect(writes).toContainText('Grant');
    await expect(writes).toContainText('No');
    await expect(page.locator(`${DIALOG} [data-computed="f_grant"]`)).toBeVisible();
    await expect(page.locator(`${DIALOG} [data-configurator-checks]`)).toContainText(
      'the server decides this check',
    );
    await page.locator(`${DIALOG} [data-configurator-apply]`).click();

    await expect(option(page, 'f_subsidy', 'Do not claim')).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.locator('[data-configurator-blocker="unavailableOption"]')).toHaveCount(0);
    await expect(page.locator(STATUS)).toContainText('the server decides this check');
  });
});

test.describe('the configurator confirmation leaves persistence untouched', () => {
  /** The committed draft this page stored for the laptop, or the empty string. */
  async function storedDraft(page: Page): Promise<string> {
    return page.evaluate(() => window.localStorage.getItem('axiom.example.web.draft.laptop') ?? '');
  }

  /** The number of submissions the device queued for the server. */
  async function queued(page: Page): Promise<number> {
    return page.evaluate(async () => {
      const open = indexedDB.open('axiom.example.web.offline');
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        open.onsuccess = () => {
          resolve(open.result);
        };
        open.onerror = () => {
          reject(new Error('the offline database did not open'));
        };
      });
      if (!database.objectStoreNames.contains('submissions')) {
        database.close();
        return 0;
      }
      const count = await new Promise<number>((resolve, reject) => {
        const request = database
          .transaction('submissions', 'readonly')
          .objectStore('submissions')
          .count();
        request.onsuccess = () => {
          resolve(request.result);
        };
        request.onerror = () => {
          reject(new Error('the queue could not be counted'));
        };
      });
      database.close();
      return count;
    });
  }

  test('a staged selection and its decline write no draft and queue nothing', async ({ page }) => {
    await openConfigurator(page, 'laptop');
    const before = await storedDraft(page);
    expect(await queued(page)).toBe(0);

    // A committed change still autosaves: the draft is the record, and the record moved.
    await page.locator('[data-binding="f_chassis"] select').selectOption({ label: '15 inch' });
    await expect.poll(async () => (await storedDraft(page)).includes('chassis_15')).toBe(true);
    const afterCommit = await storedDraft(page);

    // Selecting a refused option commits nothing, and declining writes nothing either.
    await choose(page, 'f_ram', '128 GB');
    await expect(page.locator(DIALOG)).toBeVisible();
    await page.locator(`${DIALOG} [data-configurator-decline]`).click();
    await expect(page.locator(DIALOG)).toHaveCount(0);

    expect(await storedDraft(page)).toBe(afterCommit);
    expect(before === afterCommit).toBe(false);
    expect(await queued(page)).toBe(0);

    // Acceptance is a committed write too, although neither the alternative nor Apply is a form
    // input event. The persisted record must contain both sides of the atomic repair.
    await choose(page, 'f_ram', '128 GB');
    await page.locator(`${DIALOG} [data-configurator-alternative="suggest.cpu_40"]`).click();
    await page.locator(`${DIALOG} [data-configurator-apply]`).click();
    await expect.poll(async () => (await storedDraft(page)).includes('"f_ram":128')).toBe(true);
    expect(await storedDraft(page)).toContain('"f_cpu":"core_40"');
    expect(await queued(page)).toBe(0);
  });
});

test.describe('the configurator routes are reachable from the gallery', () => {
  for (const name of ['laptop', 'car', 'home-upgrade']) {
    test(`${name} opens as its own workspace`, async ({ page }) => {
      await page.goto('/');
      await enterFixture(page, name);
      await expect(page.locator('[data-fixture]')).toHaveAttribute('data-fixture', name);
      await expect(page.locator(STATUS)).toBeVisible();
    });
  }
});
