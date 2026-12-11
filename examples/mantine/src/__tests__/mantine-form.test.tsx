// @vitest-environment jsdom
import { compile } from '@azx-pbc/axiom-compiler';
import { MantineProvider } from '@mantine/core';
import { FormProvider, renderLayout, useField, useForm } from '@azx-pbc/axiom-react';
import type { RenderControlNode } from '@azx-pbc/axiom-react';
import type { CompiledSchema } from '@azx-pbc/axiom-runtime';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { App } from '../App';
import { COMPILED, EDITABLE } from '../artifact';
import { DRAFT_KEY } from '../draft';
import { BarcodeScanContext } from '../host-actions';
import { MantineControl } from '../MantineControl';
import { MantineForm } from '../MantineForm';

/**
 * The Mantine host, driven through the controls a user sees.
 *
 * The suite never reaches into a store: every assertion is made through the markup Mantine
 * painted, exactly as a browser test of an adopter's page would. It is the proof the hooks, not
 * Axiom's reference UI, carry the label, the write, the failure, the visibility rule, the rows,
 * the structured controls, the draft and the submit verdict.
 */

/** jsdom has no layout engine; Mantine asks for a media list and a resize observer on mount. */
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

/** Platform stubs are removed when the file ends, so the next file sees the environment it expects. */
const platformRestores: (() => void)[] = [];

function installPlatform(target: object, key: PropertyKey, value: unknown): void {
  const original = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { configurable: true, value });
  platformRestores.push(() => {
    if (original === undefined) Reflect.deleteProperty(target, key);
    else Object.defineProperty(target, key, original);
  });
}

function mediaQueryList(query: string): MediaQueryList {
  return {
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  };
}

beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) {
    installPlatform(globalThis, 'ResizeObserver', ResizeObserverStub);
  }
  // jsdom defines `matchMedia` but its implementation returns nothing, which is what Mantine's
  // media-query hook calls `addEventListener` on. The example's tests own the list instead.
  installPlatform(window, 'matchMedia', mediaQueryList);
  if (typeof Element.prototype.scrollIntoView !== 'function') {
    installPlatform(Element.prototype, 'scrollIntoView', () => undefined);
  }
  // jsdom ships no font-loading set; Mantine's autosizing textarea subscribes to one.
  if (document.fonts === undefined) {
    installPlatform(document, 'fonts', {
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    });
  }
});

afterAll(() => {
  for (const restore of platformRestores.splice(0)) restore();
});

beforeEach(() => {
  globalThis.localStorage.clear();
});

afterEach(cleanup);

function contactInput(): HTMLInputElement {
  // The required marker is visible text, so the accessible name is the durable query: an
  // `aria-hidden` asterisk still appears in the label's text content.
  const element = screen.getByRole('textbox', { name: /Contact name/ });
  if (!(element instanceof HTMLInputElement)) {
    throw new Error('the contact control is not an input');
  }
  return element;
}

/** One binding's committed text, kept visible while a different control occupies the page. */
function BindingValue({ fieldId }: { readonly fieldId: string }): ReactElement {
  const field = useField(fieldId);
  return <output data-testid={`binding-${fieldId}`}>{field.text}</output>;
}

/** The same adapter slot, rebound to another barcode without changing its layout identity. */
function selectedBarcodeNode(schema: CompiledSchema, fieldId: string): RenderControlNode {
  const node = renderLayout({
    layout: [{ kind: 'field', nodeId: 'selected', fieldId, colSpan: 1, visible: true }],
    fields: schema.fields,
    translate: (key) => key,
  })[0];
  if (node?.kind !== 'field') throw new Error('the switch fixture painted no barcode control');
  return node;
}

/** One field's painted frame, from the id the render tree places on it. */
function frame(fieldId: string): HTMLElement {
  return screen.getByTestId(`field-${fieldId}`);
}

/** The record panel's line for one field. */
function recordLine(fieldId: string): string {
  return screen.getByTestId(`record-${fieldId}`).textContent ?? '';
}

/** Chooses the option at one declared index by the combobox's own keyboard contract. */
function chooseAt(combobox: HTMLElement, index: number): void {
  fireEvent.keyDown(combobox, { key: 'ArrowDown', code: 'ArrowDown' });
  for (let step = 0; step < index; step += 1) {
    fireEvent.keyDown(combobox, { key: 'ArrowDown', code: 'ArrowDown' });
  }
  fireEvent.keyDown(combobox, { key: 'Enter', code: 'Enter' });
}

describe('a Mantine control bound to an Axiom binding', () => {
  it('paints the label, the help text and the required state from the declaration', () => {
    render(<App />);

    const input = contactInput();
    expect(input.getAttribute('aria-required')).toBe('true');
    expect(input.getAttribute('aria-invalid')).not.toBe('true');
    // Mantine's Input.Wrapper links the description into the control's describedby.
    expect(input.getAttribute('aria-describedby')).toContain('@description');
    expect(screen.getByText('Who did you meet?')).toBeTruthy();
    // The accessible name is the declaration's label, not the field id.
    expect(input.getAttribute('aria-label')).toBeNull();
  });

  it('writes a typed value through the binding and publishes it to the record and the summary', async () => {
    render(<App />);

    fireEvent.change(contactInput(), { target: { value: 'Ada' } });

    await waitFor(() => {
      expect(recordLine('f_contact_name')).toBe('Ada');
    });
    await waitFor(() => {
      expect(screen.getByTestId('readout-contact').textContent).toBe('Ada');
    });
    // The control is driven by the binding, so the input shows what the record holds.
    expect(contactInput().value).toBe('Ada');
  });

  it('shows a rule failure under the control it belongs to, and clears it when the rule passes', async () => {
    render(<App />);

    fireEvent.change(contactInput(), { target: { value: 'ab' } });

    await waitFor(() => {
      expect(
        within(frame('f_contact_name')).getByText('Please enter at least three characters.'),
      ).toBeTruthy();
    });
    expect(contactInput().getAttribute('aria-invalid')).toBe('true');

    fireEvent.change(contactInput(), { target: { value: 'Ada' } });

    await waitFor(() => {
      expect(
        within(frame('f_contact_name')).queryByText('Please enter at least three characters.'),
      ).toBeNull();
    });
  });

  it('hides a field whose visible rule fails, and reveals it when the switch passes the rule', async () => {
    render(<App />);

    expect(screen.queryByRole('textbox', { name: /Why is it urgent\?/ })).toBeNull();

    const urgent = screen.getByRole('switch', { name: /Mark as urgent/ });
    fireEvent.click(urgent);

    const note = await screen.findByRole('textbox', { name: /Why is it urgent\?/ });
    expect(note).toBeTruthy();

    fireEvent.click(urgent);

    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: /Why is it urgent\?/ })).toBeNull();
    });
  });

  it('adds and removes rows by the engine row key, and repaints the computed readout', async () => {
    render(<App />);

    expect(screen.getByTestId('record-rows-f_rows').textContent).toBe('1');
    expect(screen.getByTestId('readout-total-quantity').textContent).toBe('1');

    fireEvent.click(screen.getByRole('button', { name: 'Add line' }));

    await waitFor(() => {
      expect(screen.getByTestId('record-rows-f_rows').textContent).toBe('2');
    });
    // The new row's host-supplied starter quantity is one, so the computed sum follows.
    await waitFor(() => {
      expect(screen.getByTestId('readout-total-quantity').textContent).toBe('2');
    });
    expect(screen.getByTestId('row-row_2')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Remove row row_1' }));

    await waitFor(() => {
      expect(screen.getByTestId('record-rows-f_rows').textContent).toBe('1');
    });
    expect(screen.queryByTestId('row-row_1')).toBeNull();
    expect(screen.getByTestId('row-row_2')).toBeTruthy();
  });

  it('keeps a natural-key row and its focused input mounted while that key is typed', async () => {
    const user = userEvent.setup();
    render(<App />);

    const row = screen.getByTestId('row-row_1');
    const keyInput = within(row).getByRole('textbox', { name: /Code/ });

    // Each keystroke rewrites the row's committed key; the mounted row and input must not move.
    await user.type(keyInput, 'abc');

    expect(screen.getByTestId('row-row_1abc')).toBe(row);
    expect(within(row).getByRole('textbox', { name: /Code/ })).toBe(keyInput);
    expect(document.activeElement).toBe(keyInput);
    expect(keyInput).toHaveProperty('value', 'row_1abc');
    // The rename retired no session state: the row's quantity still feeds the computed readout.
    expect(screen.getByTestId('readout-total-quantity').textContent).toBe('1');
  });

  it('keeps a newly added row and its focused input mounted while its key is typed', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Add line' }));
    const row = await screen.findByTestId('row-row_2');
    const keyInput = within(row).getByRole('textbox', { name: /Code/ });

    await user.type(keyInput, 'xyz');

    expect(screen.getByTestId('row-row_2xyz')).toBe(row);
    expect(within(row).getByRole('textbox', { name: /Code/ })).toBe(keyInput);
    expect(document.activeElement).toBe(keyInput);
    expect(keyInput).toHaveProperty('value', 'row_2xyz');
    expect(screen.getByTestId('readout-total-quantity').textContent).toBe('2');
  });

  it('refuses a submit with the blocker sentence, then accepts it and issues a receipt', async () => {
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    const blocked = await screen.findByTestId('submit-blocked');
    expect(within(blocked).getByText('Please name the person you met.')).toBeTruthy();
    expect(screen.getByText('BLOCKED')).toBeTruthy();

    fireEvent.change(contactInput(), { target: { value: 'Ada' } });

    await waitFor(() => {
      expect(screen.queryByTestId('submit-blocked')).toBeNull();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));

    const receipt = await screen.findByTestId('receipt');
    expect(within(receipt).getByTestId('receipt-id').textContent).toMatch(/^Receipt rcpt_/u);
    expect(within(receipt).getByText(/\d+ answers recorded/u)).toBeTruthy();
    expect(screen.getByText('SUBMIT')).toBeTruthy();
  });

  it('writes a signature through the host ceremony as a system operation', async () => {
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: 'Sign' }));

    await waitFor(() => {
      expect(recordLine('f_signature')).not.toBe('—');
    });
    expect(recordLine('f_signature')).toContain('Signed');
    expect(recordLine('f_signature')).not.toContain('sig_');
  });
});

describe('a barcode control', () => {
  it('applies every manual-entry hint and writes the code as a string', async () => {
    const compiled: CompiledSchema = {
      schemaId: 's_mantine_barcode',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_barcode',
          primitive: 'string',
          control: 'barcode',
          labelKey: 'field.barcode',
        },
      ],
      layout: [{ kind: 'field', fieldId: 'f_barcode', colSpan: 1 }],
      messages: {
        'form.title': {
          en: { source: 'Assets', nodes: [{ kind: 'content', value: 'Assets' }], locale: 'en' },
        },
        'field.barcode': {
          en: {
            source: 'Asset barcode',
            nodes: [{ kind: 'content', value: 'Asset barcode' }],
            locale: 'en',
          },
        },
      },
    };
    render(
      <MantineProvider>
        <FormProvider
          compiled={compiled}
          initialValues={{ f_barcode: null }}
          access={[{ fieldId: 'f_barcode', access: 'read_write' }]}
        >
          <MantineForm />
        </FormProvider>
      </MantineProvider>,
    );

    const input = screen.getByRole('textbox', { name: 'Asset barcode' });
    expect(input.getAttribute('type')).toBe('text');
    expect(input.getAttribute('inputmode')).toBe('text');
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.getAttribute('autocorrect')).toBe('off');
    expect(input.getAttribute('autocapitalize')).toBe('none');
    // This page supplies no scanner, so the manual entry is the whole control: no button is
    // painted for a port that could not answer.
    expect(screen.queryByRole('button', { name: /^Scan barcode for/u })).toBeNull();

    fireEvent.change(input, { target: { value: 'TR-4471' } });
    await waitFor(() => {
      expect(recordLine('f_barcode')).toBe('TR-4471');
    });
  });

  it('writes the code the page’s scanner reads through the same binding', async () => {
    render(<App />);

    const input = within(frame('f_asset_code')).getByRole('textbox');
    fireEvent.click(screen.getByRole('button', { name: 'Scan barcode for Asset barcode' }));

    await waitFor(() => {
      expect(recordLine('f_asset_code')).toBe('TRF-2026-0142');
    });
    expect(input).toHaveProperty('value', 'TRF-2026-0142');
  });

  it('refuses a malformed null answer instead of clearing the stored code', async () => {
    // A JavaScript scanner can cross this host boundary without the TypeScript return contract.
    // Null is not a cancellation spelling and must not become an instruction to erase the code.
    const answer = Promise.resolve(null) as unknown as Promise<string | undefined>;
    render(
      <MantineProvider>
        <BarcodeScanContext value={() => answer}>
          <FormProvider
            compiled={COMPILED}
            initialValues={{ f_asset_code: 'OLD-1' }}
            access={EDITABLE}
          >
            <MantineForm />
          </FormProvider>
        </BarcodeScanContext>
      </MantineProvider>,
    );

    const trigger = screen.getByRole('button', { name: 'Scan barcode for Asset barcode' });
    fireEvent.click(trigger);
    await waitFor(() => {
      expect(trigger).toHaveProperty('disabled', false);
    });
    expect(recordLine('f_asset_code')).toBe('OLD-1');
    expect(within(frame('f_asset_code')).getByRole('textbox')).toHaveProperty('value', 'OLD-1');
    expect(within(frame('f_asset_code')).getByRole('alert').textContent).toContain(
      'The barcode could not be scanned',
    );
  });

  it('does not overwrite a newer manual edit when the pending scan settles', async () => {
    const pending = Promise.withResolvers<string | undefined>();
    render(
      <MantineProvider>
        <BarcodeScanContext value={() => pending.promise}>
          <FormProvider
            compiled={COMPILED}
            initialValues={{ f_asset_code: 'OLD-1' }}
            access={EDITABLE}
          >
            <MantineForm />
          </FormProvider>
        </BarcodeScanContext>
      </MantineProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Scan barcode for Asset barcode' });
    const input = within(frame('f_asset_code')).getByRole('textbox');
    fireEvent.click(trigger);
    fireEvent.change(input, { target: { value: 'MANUAL-3' } });
    await waitFor(() => {
      expect(recordLine('f_asset_code')).toBe('MANUAL-3');
    });

    pending.resolve('LATE-5');
    await waitFor(() => {
      expect(trigger).toHaveProperty('disabled', false);
    });
    expect(recordLine('f_asset_code')).toBe('MANUAL-3');
    expect(input).toHaveProperty('value', 'MANUAL-3');
  });

  it('does not resurrect a stale failure after a newer manual edit', async () => {
    const pending = Promise.withResolvers<string | undefined>();
    render(
      <MantineProvider>
        <BarcodeScanContext value={() => pending.promise}>
          <FormProvider
            compiled={COMPILED}
            initialValues={{ f_asset_code: 'OLD-1' }}
            access={EDITABLE}
          >
            <MantineForm />
          </FormProvider>
        </BarcodeScanContext>
      </MantineProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'Scan barcode for Asset barcode' });
    const input = within(frame('f_asset_code')).getByRole('textbox');
    fireEvent.click(trigger);
    fireEvent.change(input, { target: { value: 'MANUAL-3' } });
    await waitFor(() => {
      expect(recordLine('f_asset_code')).toBe('MANUAL-3');
    });

    pending.reject(new Error('late camera failure'));
    await waitFor(() => {
      expect(trigger).toHaveProperty('disabled', false);
    });
    expect(recordLine('f_asset_code')).toBe('MANUAL-3');
    expect(input).toHaveProperty('value', 'MANUAL-3');
    expect(within(frame('f_asset_code')).queryByRole('alert')).toBeNull();
  });

  it('ignores a settlement after the control switches to another barcode binding', async () => {
    const declaration = COMPILED.fields.find((field) => field.fieldId === 'f_asset_code');
    if (declaration === undefined) throw new Error('the fixture has no barcode declaration');
    const other = { ...declaration, fieldId: 'f_other' };
    const schema: CompiledSchema = {
      ...COMPILED,
      fields: [declaration, other],
      layout: [],
      rules: [],
    };
    const pending = Promise.withResolvers<string | undefined>();
    const surface = (fieldId: string): ReactElement => (
      <MantineProvider>
        <BarcodeScanContext value={() => pending.promise}>
          <FormProvider
            compiled={schema}
            initialValues={{ f_asset_code: 'OLD-1', f_other: 'OTHER-2' }}
            access={[
              { fieldId: 'f_asset_code', access: 'read_write' },
              { fieldId: 'f_other', access: 'read_write' },
            ]}
          >
            <MantineControl node={selectedBarcodeNode(schema, fieldId)} translate={(key) => key} />
            <BindingValue fieldId="f_asset_code" />
            <BindingValue fieldId="f_other" />
          </FormProvider>
        </BarcodeScanContext>
      </MantineProvider>
    );
    const view = render(surface('f_asset_code'));
    fireEvent.click(screen.getByRole('button', { name: 'Scan barcode for field.asset_code' }));
    view.rerender(surface('f_other'));
    expect(screen.getByRole('textbox')).toHaveProperty('value', 'OTHER-2');

    pending.resolve('LATE-5');
    await pending.promise;
    await Promise.resolve();
    expect(screen.getByTestId('binding-f_asset_code').textContent).toBe('OLD-1');
    expect(screen.getByTestId('binding-f_other').textContent).toBe('OTHER-2');
  });

  it('commits a scan to the row renamed while its scanner was open', async () => {
    const compiled = compile(
      JSON.stringify({
        schemaId: 's_mantine_row_barcode',
        schemaVersion: 1,
        exprVersion: 1,
        locales: ['en'],
        defaultLocale: 'en',
        fields: [
          {
            fieldId: 'f_rows',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_row_code' },
            labelKey: 'l.rows',
            fields: [
              {
                fieldId: 'f_row_code',
                primitive: 'string',
                control: 'text',
                labelKey: 'l.row_code',
              },
              {
                fieldId: 'f_asset_code',
                primitive: 'string',
                control: 'barcode',
                labelKey: 'l.asset_code',
              },
            ],
          },
        ],
        rules: [],
        layout: [{ kind: 'field', fieldId: 'f_rows', colSpan: 1 }],
        messages: {
          'form.title': { en: 'Assets' },
          'l.rows': { en: 'Rooms' },
          'l.row_code': { en: 'Room code' },
          'l.asset_code': { en: 'Asset barcode' },
        },
      }),
    );
    if (!compiled.ok) throw new Error('row barcode schema failed to compile');
    const pending = Promise.withResolvers<string | undefined>();
    const user = userEvent.setup();
    render(
      <MantineProvider>
        <BarcodeScanContext value={() => pending.promise}>
          <FormProvider
            compiled={compiled.schema}
            initialValues={{ f_rows: [{ f_row_code: 'row_1', f_asset_code: 'OLD-1' }] }}
            access={[
              { fieldId: 'f_rows', access: 'read_write' },
              { fieldId: 'f_row_code', access: 'read_write' },
              { fieldId: 'f_asset_code', access: 'read_write' },
            ]}
          >
            <MantineForm />
          </FormProvider>
        </BarcodeScanContext>
      </MantineProvider>,
    );
    const row = screen.getByTestId('row-row_1');
    const barcodeInput = within(row).getByRole('textbox', { name: 'Asset barcode' });
    const scan = within(row).getByRole('button', { name: 'Scan barcode for Asset barcode' });
    await user.click(scan);
    expect(scan).toHaveProperty('disabled', true);

    await user.type(within(row).getByRole('textbox', { name: 'Room code' }), 'abc');

    expect(screen.getByTestId('row-row_1abc')).toBe(row);
    expect(within(row).getByRole('textbox', { name: 'Asset barcode' })).toBe(barcodeInput);
    expect(within(row).getByRole('button', { name: 'Scan barcode for Asset barcode' })).toBe(scan);
    expect(scan).toHaveProperty('disabled', true);

    pending.resolve('SCANNED-1');
    await waitFor(() => {
      expect(barcodeInput).toHaveProperty('value', 'SCANNED-1');
    });
    expect(scan).toHaveProperty('disabled', false);
  });

  it('states a scan the page could not answer, and keeps the manual entry', async () => {
    render(
      <MantineProvider>
        <BarcodeScanContext value={() => Promise.reject(new Error('the camera is busy'))}>
          <FormProvider compiled={COMPILED} initialValues={{}} access={EDITABLE}>
            <MantineForm />
          </FormProvider>
        </BarcodeScanContext>
      </MantineProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Scan barcode for Asset barcode' }));
    const alert = await within(frame('f_asset_code')).findByRole('alert');
    expect(alert.textContent).toContain('The barcode could not be scanned');
    // The host's own reason reaches the reader instead of being discarded.
    expect(alert.textContent).toContain('the camera is busy');
    expect(alert.textContent).toContain('Enter the code manually instead.');

    // The sentence asks for the manual path, and that path still writes.
    fireEvent.change(within(frame('f_asset_code')).getByRole('textbox'), {
      target: { value: 'TYPED-9' },
    });
    await waitFor(() => {
      expect(recordLine('f_asset_code')).toBe('TYPED-9');
    });
    expect(within(frame('f_asset_code')).queryByRole('alert')).toBeNull();
  });
});

describe('the structured controls, composed from Mantine components', () => {
  it('writes a duration as the canonical amount and declared unit', async () => {
    render(<App />);

    const input = within(frame('f_visit_duration')).getByRole('textbox');
    fireEvent.change(input, { target: { value: '45' } });

    await waitFor(() => {
      expect(recordLine('f_visit_duration')).toBe('45 minutes');
    });
  });

  it('writes a clock time only when the text names one', async () => {
    render(<App />);

    const input = screen.getByLabelText(/Visit time/);
    fireEvent.change(input, { target: { value: '10:30' } });

    await waitFor(() => {
      expect(recordLine('f_visit_time')).toBe('10:30');
    });

    fireEvent.change(input, { target: { value: '11:45' } });
    await waitFor(() => {
      expect(recordLine('f_visit_time')).toBe('11:45');
    });
  });

  it('writes an address only once the closed record is complete', async () => {
    render(<App />);

    const address = frame('f_site_address');
    fireEvent.change(within(address).getByLabelText(/Address line 1/), {
      target: { value: '12 Harbour Road' },
    });
    fireEvent.change(within(address).getByLabelText(/^City/), {
      target: { value: 'Sydney' },
    });
    fireEvent.change(within(address).getByLabelText(/Postcode/), {
      target: { value: '2000' },
    });

    // Three members are not an address: the wire keeps the previous (absent) value.
    expect(recordLine('f_site_address')).toBe('—');

    chooseAt(within(address).getByRole('combobox'), 0);

    await waitFor(() => {
      expect(recordLine('f_site_address')).toBe('12 Harbour Road, Sydney 2000, AU');
    });
  });

  it.each([
    { kind: 'blank', postalCode: '' },
    { kind: 'whitespace-only', postalCode: '   ' },
  ])('commits and displays an address with a $kind postal code', async ({ postalCode }) => {
    render(<App />);

    const address = frame('f_site_address');
    const postalInput = within(address).getByLabelText(/Postcode/);
    expect(postalInput.getAttribute('aria-required')).toBe('false');
    fireEvent.change(within(address).getByLabelText(/Address line 1/), {
      target: { value: '12 Harbour Road' },
    });
    fireEvent.change(within(address).getByLabelText(/^City/), {
      target: { value: 'Sydney' },
    });
    fireEvent.change(postalInput, { target: { value: postalCode } });
    chooseAt(within(address).getByRole('combobox'), 0);

    await waitFor(() => {
      expect(recordLine('f_site_address')).toBe('12 Harbour Road, Sydney, AU');
    });
  });

  it('writes a coordinate from the manual pair and keeps both bounds', async () => {
    render(<App />);

    const coordinate = frame('f_site_location');
    expect(within(coordinate).getByText('Decimal degrees from -90 to 90.')).toBeTruthy();

    fireEvent.change(within(coordinate).getByLabelText(/Latitude/), {
      target: { value: '37.7749' },
    });
    // One member is not a coordinate; nothing is written until both are valid.
    expect(recordLine('f_site_location')).toBe('—');

    fireEvent.change(within(coordinate).getByLabelText(/Longitude/), {
      target: { value: '-122.4194' },
    });

    await waitFor(() => {
      expect(recordLine('f_site_location')).toBe('37.7749, -122.4194');
    });
  });

  it('writes a quantity as canonical text and its declared unit', async () => {
    render(<App />);

    const quantity = frame('f_material_quantity');
    fireEvent.change(within(quantity).getByRole('textbox'), { target: { value: '12' } });
    await waitFor(() => {
      expect(recordLine('f_material_quantity')).toBe('12 m');
    });

    chooseAt(within(quantity).getByRole('combobox'), 1);

    await waitFor(() => {
      expect(recordLine('f_material_quantity')).toBe('12 each');
    });
  });

  it('writes a rating from the declared star scale and a likert point from its radio group', async () => {
    render(<App />);

    // Mantine's star input only previews on change; the label is the element that commits.
    const star = within(frame('f_satisfaction')).getByRole('radio', { name: '4 stars' });
    const starLabel = document.querySelector(`label[for="${star.id}"]`);
    if (starLabel === null) throw new Error('the star has no label');
    fireEvent.click(starLabel);
    await waitFor(() => {
      expect(recordLine('f_satisfaction')).toBe('4');
    });

    fireEvent.click(within(frame('f_effort')).getByRole('radio', { name: 'Agree' }));
    await waitFor(() => {
      expect(recordLine('f_effort')).toBe('4');
    });
  });

  it('adds free tags as the ordered array the wire holds', async () => {
    render(<App />);

    const tags = frame('f_keywords');
    // Mantine treats a change from an input that is not the active element as an autofill and
    // ignores it, so the test focuses the field the way a reader would before typing.
    const input = within(tags).getByRole('combobox');
    if (!(input instanceof HTMLInputElement)) throw new Error('the tag field is not an input');
    input.focus();
    fireEvent.change(input, { target: { value: 'safety' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });

    await waitFor(() => {
      expect(recordLine('f_keywords')).toBe('safety');
    });
  });

  it('orders a rank by explicit moves and writes the whole array', async () => {
    render(<App />);

    const rank = frame('f_ranked_priorities');
    chooseAt(within(rank).getByRole('combobox'), 0);
    await waitFor(() => {
      expect(recordLine('f_ranked_priorities')).toBe('safety');
    });

    // The remaining domain no longer offers Safety, so the first entry is Access.
    chooseAt(within(rank).getByRole('combobox'), 0);
    await waitFor(() => {
      expect(recordLine('f_ranked_priorities')).toBe('safety, access');
    });

    fireEvent.click(within(rank).getByRole('button', { name: 'Move Access up' }));

    await waitFor(() => {
      expect(recordLine('f_ranked_priorities')).toBe('access, safety');
    });
  });

  it('writes the timeslot the host offers, matched as a wire value', async () => {
    render(<App />);

    const timeslot = frame('f_follow_up');
    // The host loader answers asynchronously; the picker states that it is busy until the first
    // page arrives, then the offered windows are its domain.
    await waitFor(() => {
      expect(within(timeslot).queryByRole('status')).toBeNull();
    });
    chooseAt(within(timeslot).getByRole('combobox'), 0);

    await waitFor(() => {
      expect(recordLine('f_follow_up')).toContain('2026-11-25');
    });
  });
});

describe('the host-owned draft and receipt', () => {
  it('saves a draft with no network, and restores it over the live record', async () => {
    render(<App />);

    fireEvent.change(contactInput(), { target: { value: 'Ada' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft locally' }));

    await waitFor(() => {
      expect(screen.getByTestId('draft-notice').textContent).toContain('Draft saved');
    });
    expect(globalThis.localStorage.getItem(DRAFT_KEY)).not.toBeNull();

    fireEvent.change(contactInput(), { target: { value: 'Grace' } });
    await waitFor(() => {
      expect(recordLine('f_contact_name')).toBe('Grace');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Restore draft' }));

    await waitFor(() => {
      expect(recordLine('f_contact_name')).toBe('Ada');
    });
    expect(screen.getByTestId('draft-notice').textContent).toContain('restored');
  });

  it('refuses a stored draft the wire reader does not admit', async () => {
    globalThis.localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({
        schemaId: 's_mantine_field_report',
        schemaVersion: 1,
        savedAt: '2026-11-24T00:00:00.000Z',
        values: { f_visit_time: 'not a time' },
      }),
    );

    render(<App />);

    expect(await screen.findByText(/The stored draft was refused/u)).toBeTruthy();
  });
});

describe('Mantine adapter parity for clearing text and nested row containers', () => {
  function RawFieldValue({
    fieldId,
    rowKey,
  }: {
    readonly fieldId: string;
    readonly rowKey?: string | number;
  }): ReactElement {
    const field = useField(fieldId, rowKey);
    return (
      <output data-testid={`raw-${fieldId}-${String(rowKey ?? '')}`}>
        {JSON.stringify(field.value ?? null)}
      </output>
    );
  }

  it('writes null instead of empty string when clearing text and textarea inputs', () => {
    const compiled = compile(
      JSON.stringify({
        schemaId: 's_mantine_clear_text',
        schemaVersion: 1,
        exprVersion: 1,
        locales: ['en'],
        defaultLocale: 'en',
        fields: [
          { fieldId: 'f_short', primitive: 'string', control: 'text', labelKey: 'l.short' },
          { fieldId: 'f_notes', primitive: 'string', control: 'textarea', labelKey: 'l.notes' },
        ],
        rules: [],
        layout: [
          {
            kind: 'section',
            titleKey: 'l.section',
            columns: 1,
            children: [
              { kind: 'field', fieldId: 'f_short', colSpan: 1 },
              { kind: 'field', fieldId: 'f_notes', colSpan: 1 },
            ],
          },
        ],
        messages: {
          'form.title': { en: 'Clear text' },
          'l.section': { en: 'Fields' },
          'l.short': { en: 'Short text' },
          'l.notes': { en: 'Long notes' },
        },
      }),
    );
    if (!compiled.ok) throw new Error('clear text schema failed to compile');

    render(
      <MantineProvider>
        <FormProvider
          compiled={compiled.schema}
          initialValues={{ f_short: 'Hello', f_notes: 'Details' }}
          access={[
            { fieldId: 'f_short', access: 'read_write' },
            { fieldId: 'f_notes', access: 'read_write' },
          ]}
        >
          <MantineForm />
          <RawFieldValue fieldId="f_short" />
          <RawFieldValue fieldId="f_notes" />
        </FormProvider>
      </MantineProvider>,
    );

    const shortInput = screen.getByRole('textbox', { name: 'Short text' });
    const notesInput = screen.getByRole('textbox', { name: 'Long notes' });
    fireEvent.change(shortInput, { target: { value: '' } });
    fireEvent.change(notesInput, { target: { value: '' } });

    expect(screen.getByTestId('raw-f_short-').textContent).toBe('null');
    expect(screen.getByTestId('raw-f_notes-').textContent).toBe('null');
  });

  it('forwards rowKey into nested record members and guards nested repeating records inside a row', () => {
    const compiled = compile(
      JSON.stringify({
        schemaId: 's_mantine_nested_row',
        schemaVersion: 1,
        exprVersion: 1,
        locales: ['en'],
        defaultLocale: 'en',
        fields: [
          {
            fieldId: 'f_rooms',
            primitive: 'array',
            rowKey: { mode: 'natural', fieldId: 'f_room_id' },
            labelKey: 'l.rooms',
            fields: [
              { fieldId: 'f_room_id', primitive: 'string', control: 'text', labelKey: 'l.room_id' },
              {
                fieldId: 'f_spec',
                primitive: 'record',
                labelKey: 'l.spec',
                fields: [
                  {
                    fieldId: 'f_wattage',
                    primitive: 'string',
                    control: 'text',
                    labelKey: 'l.wattage',
                  },
                ],
              },
              {
                fieldId: 'f_subitems',
                primitive: 'array',
                rowKey: { mode: 'assigned' },
                labelKey: 'l.subitems',
                fields: [
                  { fieldId: 'f_tag', primitive: 'string', control: 'text', labelKey: 'l.tag' },
                ],
              },
            ],
          },
        ],
        rules: [],
        layout: [
          {
            kind: 'section',
            titleKey: 'l.section',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_rooms', colSpan: 1 }],
          },
        ],
        messages: {
          'form.title': { en: 'Nested rows' },
          'l.section': { en: 'Rooms' },
          'l.rooms': { en: 'Rooms' },
          'l.room_id': { en: 'Room' },
          'l.spec': { en: 'Specification' },
          'l.wattage': { en: 'Wattage' },
          'l.subitems': { en: 'Subitems' },
          'l.tag': { en: 'Tag' },
        },
      }),
    );
    if (!compiled.ok) throw new Error('nested row schema failed to compile');

    render(
      <MantineProvider>
        <FormProvider
          compiled={compiled.schema}
          initialValues={{
            f_rooms: [
              { f_room_id: 'kitchen', f_spec: { f_wattage: '100W' } },
              { f_room_id: 'garage', f_spec: { f_wattage: '200W' } },
            ],
          }}
          access={[
            { fieldId: 'f_rooms', access: 'read_write' },
            { fieldId: 'f_room_id', access: 'read_write' },
            { fieldId: 'f_spec', access: 'read_write' },
            { fieldId: 'f_wattage', access: 'read_write' },
            { fieldId: 'f_subitems', access: 'read_write' },
            { fieldId: 'f_tag', access: 'read_write' },
          ]}
        >
          <MantineForm />
          <RawFieldValue fieldId="f_wattage" rowKey="kitchen" />
          <RawFieldValue fieldId="f_wattage" rowKey="garage" />
        </FormProvider>
      </MantineProvider>,
    );

    const kitchenRow = screen.getByTestId('row-kitchen');
    const garageRow = screen.getByTestId('row-garage');
    expect(within(kitchenRow).getByTestId('nested-records-f_subitems').textContent).toContain(
      'contains another list',
    );
    const garageWattage = within(garageRow).getByRole('textbox', { name: 'Wattage' });
    fireEvent.change(garageWattage, { target: { value: '250W' } });

    expect(screen.getByTestId('raw-f_wattage-kitchen').textContent).toBe('"100W"');
    expect(screen.getByTestId('raw-f_wattage-garage').textContent).toBe('"250W"');
  });

  it('omits hidden scalar and nested record members inside a visible record', () => {
    const compiled = compile(
      JSON.stringify({
        schemaId: 's_mantine_hidden_record_members',
        schemaVersion: 1,
        exprVersion: 1,
        locales: ['en'],
        defaultLocale: 'en',
        fields: [
          {
            fieldId: 'f_record',
            primitive: 'record',
            labelKey: 'l.record',
            fields: [
              { fieldId: 'f_open', primitive: 'string', control: 'text', labelKey: 'l.open' },
              { fieldId: 'f_secret', primitive: 'string', control: 'text', labelKey: 'l.secret' },
              {
                fieldId: 'f_nested',
                primitive: 'record',
                labelKey: 'l.nested',
                fields: [
                  {
                    fieldId: 'f_nested_leaf',
                    primitive: 'string',
                    control: 'text',
                    labelKey: 'l.nested_leaf',
                  },
                ],
              },
            ],
          },
        ],
        rules: [],
        layout: [
          {
            kind: 'section',
            titleKey: 'l.section',
            columns: 1,
            children: [{ kind: 'field', fieldId: 'f_record', colSpan: 1 }],
          },
        ],
        messages: {
          'form.title': { en: 'Record visibility' },
          'l.section': { en: 'Details' },
          'l.record': { en: 'Primary record' },
          'l.open': { en: 'Visible sibling' },
          'l.secret': { en: 'Hidden scalar' },
          'l.nested': { en: 'Hidden nested record' },
          'l.nested_leaf': { en: 'Nested leaf' },
        },
      }),
    );
    if (!compiled.ok) throw new Error('hidden record member schema failed to compile');

    let exported: Readonly<Record<string, unknown>> | undefined;
    function ExportButton(): ReactElement {
      const form = useForm();
      return (
        <button
          type="button"
          onClick={() => {
            exported = form.exportSubmission();
          }}
        >
          Read export
        </button>
      );
    }

    const { container } = render(
      <MantineProvider>
        <FormProvider
          compiled={compiled.schema}
          initialValues={{
            f_record: {
              f_open: 'initial-open',
              f_secret: 'SECRET-SCALAR',
              f_nested: { f_nested_leaf: 'SECRET-LEAF' },
            },
          }}
          access={[
            { fieldId: 'f_record', access: 'read_write' },
            { fieldId: 'f_open', access: 'read_write' },
            { fieldId: 'f_secret', access: 'hidden' },
            { fieldId: 'f_nested', access: 'hidden' },
            { fieldId: 'f_nested_leaf', access: 'read_write' },
          ]}
        >
          <MantineForm />
          <ExportButton />
        </FormProvider>
      </MantineProvider>,
    );

    expect(screen.queryByRole('textbox', { name: 'Hidden scalar' })).toBeNull();
    expect(screen.queryByText('Hidden scalar')).toBeNull();
    expect(screen.queryByTestId('single-record-f_nested')).toBeNull();
    expect(screen.queryByText('Hidden nested record')).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Nested leaf' })).toBeNull();
    expect(container.textContent).not.toContain('SECRET-SCALAR');
    expect(container.textContent).not.toContain('SECRET-LEAF');

    const visibleInput = screen.getByRole('textbox', { name: 'Visible sibling' });
    expect(visibleInput).toHaveProperty('disabled', false);
    expect(visibleInput).toHaveProperty('readOnly', false);
    fireEvent.change(visibleInput, { target: { value: 'updated-open' } });
    fireEvent.click(screen.getByRole('button', { name: 'Read export' }));
    expect(exported?.['f_record']).toEqual({ f_open: 'updated-open' });
  });
});
