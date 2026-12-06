// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfiguratorStory } from '../fixtures/ConfiguratorStory.js';
import { schemaFor } from '../fixtures/control-fixtures.js';
import homeUpgradeMeta from './HomeUpgrade.stories';
import laptopMeta from './Laptop.stories';

/**
 * Story args that open a different record or host source must open a new form session.
 * FormProvider deliberately reads both at mount; a control that changes only the note while the
 * old record stays on screen would document a scenario the reviewer is not actually looking at.
 */
afterEach(cleanup);

type LaptopSurface = NonNullable<typeof laptopMeta.component>;
type LaptopRow = Parameters<LaptopSurface>[0]['row'];

function renderLaptop(row: LaptopRow): void {
  const Surface = laptopMeta.component;
  if (Surface === undefined) throw new Error('the laptop story has no surface');
  render(<Surface row={row} sourceState="ready" step="step_machine" />);
}

/** A summary card's value, read from the term and definition the story paints. */
function summaryValue(label: string): string {
  return screen.getByText(label, { exact: true }).nextElementSibling?.textContent ?? '';
}

describe('configurator story arguments', () => {
  it('opens the household record selected by the row argument', () => {
    const Surface = homeUpgradeMeta.component;
    if (Surface === undefined) throw new Error('the home upgrade story has no surface');
    const view = render(<Surface row="quoted-works" tier="client" />);
    const band = (): HTMLSelectElement => {
      const element = screen.getByRole('combobox', { name: /^Household income band/u });
      if (!(element instanceof HTMLSelectElement)) throw new Error('the band is not a select');
      return element;
    };
    expect(band().value).toBe('middle');

    view.rerender(<Surface row="high-band" tier="client" />);

    expect(band().value).toBe('high');
    expect(
      screen.getByText('The high band cannot claim the grant', { exact: false }),
    ).not.toBeNull();

    view.rerender(<Surface row="high-band" tier="server" />);
    expect(
      within(screen.getByRole('region', { name: 'Readiness' })).getByText(
        'The grant is not available to a household in the high income band.',
      ),
    ).not.toBeNull();
  });

  it('states local clearance and the remaining server check in the home dialog', async () => {
    const Surface = homeUpgradeMeta.component;
    if (Surface === undefined) throw new Error('the home upgrade story has no surface');
    render(<Surface row="gas-boiler" tier="client" />);

    fireEvent.click(screen.getByRole('button', { name: 'Switch the heating to a heat pump' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm this change' });

    expect(
      within(dialog).getByText(/Clears The grant is offered only for a heat pump/u),
    ).not.toBeNull();
    expect(within(dialog).getByText(/the server decides this check/u)).not.toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply this change' }));
    expect(screen.getByRole('combobox', { name: /^Heating/u })).toHaveProperty(
      'value',
      'heat_pump',
    );
    expect(
      document.querySelectorAll('[data-configurator-blocker="unavailableOption"]'),
    ).toHaveLength(0);
  });

  it('declines a home change and repaints the committed answer', async () => {
    const Surface = homeUpgradeMeta.component;
    if (Surface === undefined) throw new Error('the home upgrade story has no surface');
    render(<Surface row="quoted-works" tier="client" />);
    const heating = screen.getByRole('combobox', { name: /^Heating/u });

    fireEvent.change(heating, { target: { value: 'gas_boiler' } });
    const dialog = await screen.findByRole('dialog', { name: 'Confirm this change' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(heating).toHaveProperty('value', 'heat_pump');
    expect(
      document.querySelectorAll('[data-configurator-blocker="unavailableOption"]'),
    ).toHaveLength(0);
  });

  it('reopens the host source in the state selected by the source argument', async () => {
    const Surface = laptopMeta.component;
    if (Surface === undefined) throw new Error('the laptop story has no surface');
    const view = render(<Surface row="california" sourceState="ready" step="step_machine" />);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('option', { name: 'California' })).not.toBeNull();

    view.rerender(<Surface row="california" sourceState="pending" step="step_machine" />);
    // A new session starts on its first step; an implementation that keeps the old session is
    // already on Delivery, which is precisely the stale-source case this assertion catches.
    if (screen.queryByRole('combobox', { name: /^State/u }) === null) {
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    }

    expect(await screen.findByText('Loading options…')).not.toBeNull();
    expect(screen.queryByRole('option', { name: 'California' })).toBeNull();
  });

  it.each([
    { sourceState: 'rejecting', message: /The options did not load\./u },
    { sourceState: 'empty', message: 'This field has no options.' },
  ] as const)('paints the $sourceState host source state', async ({ sourceState, message }) => {
    const Surface = laptopMeta.component;
    if (Surface === undefined) throw new Error('the laptop story has no surface');
    render(<Surface row="california" sourceState={sourceState} step="step_machine" />);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByText(message)).not.toBeNull();
  });

  it('lets the laptop reader reach the Delivery step', () => {
    renderLaptop('california');

    expect(screen.getByText('0.0725')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getByRole('combobox', { name: /^State/u })).not.toBeNull();
  });

  it('opens the wizard step selected by the step argument', async () => {
    const Surface = laptopMeta.component;
    if (Surface === undefined) throw new Error('the laptop story has no surface');
    render(<Surface row="mid-checkout" sourceState="ready" step="step_delivery" />);

    expect(await screen.findByRole('combobox', { name: /^State/u })).not.toBeNull();
    expect(screen.queryByRole('combobox', { name: /^Processor/u })).toBeNull();
  });
});

describe('the laptop story scenario matrix', () => {
  it.each([
    { row: 'california', rate: '0.0725', total: '1552.98', verdict: 'Ready to submit' },
    { row: 'texas', rate: '0.0825', total: '1592.46', verdict: 'Ready to submit' },
    { row: 'oregon', rate: '0', total: '1448.00', verdict: 'Ready to submit' },
    { row: 'unknown-zip', rate: '—', total: '—', verdict: 'Cannot be submitted' },
  ] satisfies readonly {
    readonly row: LaptopRow;
    readonly rate: string;
    readonly total: string;
    readonly verdict: string;
  }[])('paints the $row record and its computed readouts', ({ row, rate, total, verdict }) => {
    renderLaptop(row);

    expect(summaryValue('Illustrative tax rate')).toBe(rate);
    expect(summaryValue('Total')).toBe(total);
    expect(screen.getByText(verdict, { exact: true })).not.toBeNull();
    if (row === 'unknown-zip') {
      expect(
        within(screen.getByRole('region', { name: 'Readiness' })).getByText(
          /no row for ZIP code 00000/u,
        ),
      ).not.toBeNull();
    }
  });

  it('keeps both carriers undetermined when the required state is unanswered', async () => {
    renderLaptop('no-state');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    for (const label of ['Standard', 'Expedited']) {
      const option = await screen.findByRole('option', { name: new RegExp(`^${label}`, 'u') });
      expect(option.getAttribute('data-option-state')).toBe('undetermined');
      expect(option.getAttribute('aria-disabled')).toBeNull();
    }
    expect(
      within(screen.getByRole('region', { name: 'Readiness' })).getByText(
        'Choose the state this is delivered to.',
      ),
    ).not.toBeNull();
    expect(screen.getByText('Cannot be submitted', { exact: true })).not.toBeNull();
  });

  it.each([
    {
      row: 'hawaii',
      label: 'Standard',
      reason: 'We do not ship this configuration to Hawaii or Alaska',
    },
    {
      row: 'alaska',
      label: 'Expedited',
      reason: 'Expedited freight does not serve Hawaii or Alaska',
    },
  ] satisfies readonly {
    readonly row: LaptopRow;
    readonly label: string;
    readonly reason: string;
  }[])('retains and explains the held carrier in $row', async ({ row, label, reason }) => {
    renderLaptop(row);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    const held = await screen.findByRole('option', { name: new RegExp(`^${label}`, 'u') });
    expect(held.getAttribute('data-option-state')).toBe('unavailable');
    expect(held.getAttribute('aria-selected')).toBe('true');
    expect(held.textContent).toContain(reason);
    expect(screen.getByText('Cannot be submitted', { exact: true })).not.toBeNull();
  });

  it('declines and accepts the memory alternative against the visible story state', async () => {
    renderLaptop('memory');
    const refused = await screen.findByRole('option', { name: /^128 GB /u });
    fireEvent.click(refused);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('option', { name: '16 GB' }).getAttribute('aria-selected')).toBe(
      'true',
    );

    fireEvent.click(screen.getByRole('option', { name: /^128 GB /u }));
    fireEvent.click(screen.getByRole('button', { name: 'Switch to the 40 core processor' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply this change' }));

    expect(screen.getByRole('combobox', { name: /^Processor/u })).toHaveProperty(
      'value',
      'core_40',
    );
    expect(screen.getByRole('combobox', { name: /^Memory/u })).toHaveProperty('value', '128');
    expect(screen.getByText('Ready to submit', { exact: true })).not.toBeNull();
  });

  it('stages the mid-checkout state change and applies pickup over it', async () => {
    renderLaptop('mid-checkout');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('combobox', { name: /^State/u });
    const hawaii = await screen.findByRole('option', { name: 'Hawaii' });
    await waitFor(() => {
      const current = screen.getByRole('combobox', { name: /^State/u });
      expect((current as HTMLSelectElement).disabled).toBe(false);
    });
    const state = screen.getByRole('combobox', { name: /^State/u });
    const optionValue = hawaii.getAttribute('value');
    if (optionValue === null) throw new Error('the host option has no control value');
    if (!(state instanceof HTMLSelectElement)) throw new Error('the state is not a select');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    setter?.call(state, optionValue);
    fireEvent.change(state);

    const dialog = await screen.findByRole('dialog', { name: 'Confirm this change' });
    expect(
      within(dialog).getByText(
        'Expedited freight does not serve Hawaii or Alaska. Choose pickup instead.',
      ),
    ).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(state.selectedOptions.item(0)?.textContent).toBe('California');
    expect(summaryValue('Total')).toBe('1577.98');
    expect(screen.getByText('Ready to submit', { exact: true })).not.toBeNull();

    setter?.call(state, optionValue);
    fireEvent.change(state);
    await screen.findByRole('dialog', { name: 'Confirm this change' });
    fireEvent.click(screen.getByRole('button', { name: 'Pick up in store instead' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply this change' }));

    expect(
      screen.getByRole('option', { name: 'Pick up in store' }).getAttribute('aria-selected'),
    ).toBe('true');
    expect(summaryValue('Total')).toBe('1552.98');
    expect(screen.getByText('Ready to submit', { exact: true })).not.toBeNull();
  });
});

describe('the configurator shell and a host-sourced combobox', () => {
  it('settles a typed search into the host domain without throwing', async () => {
    const schema = schemaFor(
      'combobox',
      { primitive: 'string' },
      {
        field: { optionSource: { kind: 'host', sourceId: 'story_states' } },
        rules: [],
      },
    );
    render(
      <ConfiguratorStory
        schema={schema}
        initialValues={{}}
        locale="en"
        note="Search the host's options."
        optionSources={{
          story_states: async () => ({
            items: [
              { value: 'AK', labelKey: 'story.value' },
              { value: 'AZ', labelKey: 'story.value' },
            ],
            nextCursor: null,
          }),
        }}
      />,
    );

    const input = screen.getByRole('combobox', { name: 'Value' });
    fireEvent.change(input, { target: { value: 'a' } });

    expect(input).toHaveProperty('value', 'a');
    await waitFor(() => {
      expect(screen.getAllByRole('option').length).toBeGreaterThan(0);
    });
  });
});
