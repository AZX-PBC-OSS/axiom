// @vitest-environment jsdom
import {
  FormProvider,
  renderLayout,
  seededIdFactory,
  useField,
  useFormHandle,
} from '@azx-pbc/axiom-react';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type { AccessOverlay, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { useState, useLayoutEffect } from 'react';
import type { FormHandle, RenderControlNode } from '@azx-pbc/axiom-react';
import {
  Control,
  FormCopyContext,
  HostActionsContext,
  RenderedForm,
  formCopy,
} from '@azx-pbc/axiom-web';
import type { BarcodeScanRequest, HostActions } from '@azx-pbc/axiom-web';
import { mountControl, schemaFor, storedValue } from './control-harness.js';
import type { AccessSpelling, ControlFixture } from './control-harness.js';

/**
 * The barcode control: the manual code, and the host's scan action beside it.
 *
 * Every case reads the record through the session or a real DOM relation rather than the markup
 * agreeing with itself, and every async case settles a promise the test owns, so a pending
 * assertion is about the control's own transition rather than about a timer.
 *
 * The access branches are pinned separately because they are the ones a scan trigger can break:
 * a masked value has no editable control at all, a fillable stored `write_only` value keeps a
 * blind manual entry and its scan trigger, an unfillable one stays static, and a `read_only`,
 * disabled or redacted read-only binding has an entry but no trigger. A host that supplies no
 * scan action keeps manual entry alone.
 */

afterEach(cleanup);

const FIXTURE: ControlFixture = { primitive: 'string' };

/** The document the unmount case holds across its re-renders, so its session is not restarted. */
const FIXTURE_SCHEMA: CompiledSchema = schemaFor('barcode', FIXTURE, { required: false });

const ENGLISH = formCopy('en');

interface MountOptions {
  readonly initial?: WireValue;
  readonly actions?: HostActions;
  readonly access?: AccessSpelling;
  readonly redacted?: boolean;
  readonly maskedDisplay?: string;
}

/** The barcode field mounted in a session, with no rule of its own to paint around. */
function mount(options: MountOptions = {}): HTMLElement {
  const { container } = mountControl('barcode', FIXTURE, {
    schema: schemaFor('barcode', FIXTURE, { required: false }),
    initialValues: { f_value: options.initial ?? null },
    translate: (key) => (key === 'l.value' ? 'Serial number' : key),
    ...(options.actions === undefined ? {} : { actions: options.actions }),
    ...(options.redacted === true ? { redacted: ['f_value'] } : {}),
    ...(options.maskedDisplay === undefined
      ? {}
      : { maskedDisplay: { f_value: options.maskedDisplay } }),
    access: [{ fieldId: 'f_value', access: options.access ?? 'read_write' }],
  });
  return container;
}

function entry(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>('[data-binding="f_value"] input');
  if (input === null) throw new Error('the barcode field painted no input');
  return input;
}

function trigger(): HTMLButtonElement {
  const button = screen.queryByRole('button');
  if (button === null) throw new Error('the barcode field painted no scan trigger');
  return button as HTMLButtonElement;
}

function scanTrigger(): HTMLButtonElement | null {
  const buttons = screen.queryAllByRole('button');
  return buttons.length === 0 ? null : (buttons[0] as HTMLButtonElement);
}

function scanStatus(container: HTMLElement): HTMLElement {
  const field = container.querySelector<HTMLElement>('[data-binding="f_value"]');
  if (field === null) throw new Error('the barcode field is not painted');
  return within(field).getByRole('status');
}

describe('a barcode with no scan action', () => {
  it('paints manual entry alone and writes the code the reader types', () => {
    const container = mount({ initial: 'TR-4471' });
    const input = entry(container);
    expect(input.type).toBe('text');
    expect(input.inputMode).toBe('text');
    expect(input.autocomplete).toBe('off');
    expect(input.getAttribute('autocorrect')).toBe('off');
    expect(input.getAttribute('autocapitalize')).toBe('none');
    expect(input.getAttribute('spellcheck')).toBe('false');
    expect(scanTrigger()).toBeNull();

    fireEvent.change(input, { target: { value: 'TR-9000' } });
    expect(storedValue(container)).toBe('TR-9000');
  });
});

describe('a barcode with a host scan action', () => {
  it('writes the decoded code in place of the one the reader typed', async () => {
    const container = mount({
      initial: 'OLD-1',
      actions: { scanBarcode: async () => 'NEW-2' },
    });
    fireEvent.click(trigger());
    await waitFor(() => {
      expect(storedValue(container)).toBe('NEW-2');
    });
    expect(entry(container).value).toBe('NEW-2');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('refuses a malformed null answer instead of clearing the stored code', async () => {
    // A JavaScript host can cross this boundary without the TypeScript return contract. Null is
    // not one of the two cancellation spellings, and the record must not read it as an empty code.
    const answer = Promise.resolve(null) as unknown as Promise<string | undefined>;
    const container = mount({ initial: 'OLD-1', actions: { scanBarcode: () => answer } });
    fireEvent.click(trigger());
    await waitFor(() => {
      expect(trigger().disabled).toBe(false);
    });
    expect(storedValue(container)).toBe('OLD-1');
    expect(screen.getByRole('alert').textContent).toContain(ENGLISH.barcodeFailed());
  });

  it('names the field and its label in the scan request', async () => {
    const scanBarcode = vi.fn(async () => 'NEW-2');
    mount({ actions: { scanBarcode } });
    fireEvent.click(trigger());
    await waitFor(() => {
      expect(scanBarcode).toHaveBeenCalledWith('f_value', {
        label: 'Serial number',
        signal: expect.any(AbortSignal),
      });
    });
  });

  it('forwards rowKey in the scan request when inside a repeating record', async () => {
    const scanBarcode = vi.fn(async () => 'ROW-CODE-9');
    const repeated: CompiledSchema = {
      schemaId: 'barcode_row_key',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_items',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_item_id' },
          labelKey: 'l.items',
          fields: [
            { fieldId: 'f_item_id', primitive: 'string', control: 'text', labelKey: 'l.item_id' },
            { fieldId: 'f_code', primitive: 'string', control: 'barcode', labelKey: 'l.value' },
          ],
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_items', colSpan: 1 }],
        },
      ],
      messages: {},
    };
    render(
      <HostActionsContext.Provider value={{ scanBarcode }}>
        <FormProvider
          compiled={repeated}
          initialValues={{
            f_items: [
              { f_item_id: 'bin-1', f_code: null },
              { f_item_id: 'bin-2', f_code: null },
            ],
          }}
          access={[
            { fieldId: 'f_items', access: 'read_write' },
            { fieldId: 'f_item_id', access: 'read_write' },
            { fieldId: 'f_code', access: 'read_write' },
          ]}
          idPrefix="barcode-rows"
          idFactory={seededIdFactory('barcode-rows')}
        >
          <RenderedForm
            fields={repeated.fields}
            translate={(key) => (key === 'l.value' ? 'Serial number' : key)}
          />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    const buttons = screen.getAllByRole('button', { name: 'Scan barcode for Serial number' });
    expect(buttons).toHaveLength(2);
    const secondButton = buttons[1];
    if (secondButton === undefined) throw new Error('expected two scan buttons');
    fireEvent.click(secondButton);
    await waitFor(() => {
      expect(scanBarcode).toHaveBeenCalledWith('f_code', {
        label: 'Serial number',
        rowKey: 'bin-2',
        signal: expect.any(AbortSignal),
      });
    });
  });

  it('states the scan in flight and settles it on the answer', async () => {
    const pending = Promise.withResolvers<string | undefined>();
    const container = mount({ initial: 'OLD-1', actions: { scanBarcode: () => pending.promise } });

    fireEvent.click(trigger());
    // The trigger is busy and not pressable, and the pending sentence is text in a status
    // region a reader hears rather than a state only colour states.
    expect(trigger().disabled).toBe(true);
    expect(trigger().getAttribute('aria-busy')).toBe('true');
    expect(scanStatus(container).textContent).toBe(ENGLISH.barcodeScanning());

    pending.resolve('NEW-2');
    await waitFor(() => {
      expect(trigger().disabled).toBe(false);
    });
    expect(trigger().getAttribute('aria-busy')).toBeNull();
    expect(scanStatus(container).textContent).toBe('');
  });

  it('does not overwrite a newer manual edit when the pending scan settles', async () => {
    const pending = Promise.withResolvers<string | undefined>();
    const container = mount({ initial: 'OLD-1', actions: { scanBarcode: () => pending.promise } });
    fireEvent.click(trigger());
    fireEvent.change(entry(container), { target: { value: 'MANUAL-3' } });
    expect(storedValue(container)).toBe('MANUAL-3');

    pending.resolve('LATE-5');
    await waitFor(() => {
      expect(trigger().disabled).toBe(false);
    });
    expect(storedValue(container)).toBe('MANUAL-3');
    expect(entry(container).value).toBe('MANUAL-3');
  });

  it('does not resurrect a stale failure after a newer manual edit', async () => {
    const pending = Promise.withResolvers<string | undefined>();
    const container = mount({ initial: 'OLD-1', actions: { scanBarcode: () => pending.promise } });
    fireEvent.click(trigger());
    fireEvent.change(entry(container), { target: { value: 'MANUAL-3' } });
    expect(storedValue(container)).toBe('MANUAL-3');

    pending.reject(new Error('late camera failure'));
    await waitFor(() => {
      expect(trigger().disabled).toBe(false);
    });
    expect(storedValue(container)).toBe('MANUAL-3');
    expect(entry(container).value).toBe('MANUAL-3');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('treats an undefined answer as a cancel that keeps the stored code and permits a retry', async () => {
    let attempts = 0;
    const container = mount({
      initial: 'OLD-1',
      actions: {
        scanBarcode: () => {
          attempts += 1;
          return Promise.resolve(attempts === 1 ? undefined : 'NEW-2');
        },
      },
    });
    fireEvent.click(trigger());
    await waitFor(() => {
      expect(trigger().disabled).toBe(false);
    });
    expect(storedValue(container)).toBe('OLD-1');
    expect(screen.queryByRole('alert')).toBeNull();

    fireEvent.click(trigger());
    await waitFor(() => {
      expect(storedValue(container)).toBe('NEW-2');
    });
    expect(attempts).toBe(2);
  });

  it('treats an empty answer as a cancel that keeps the stored code and permits a retry', async () => {
    let attempts = 0;
    const container = mount({
      initial: 'OLD-1',
      actions: {
        scanBarcode: () => {
          attempts += 1;
          return Promise.resolve(attempts === 1 ? '' : 'NEW-2');
        },
      },
    });
    fireEvent.click(trigger());
    await waitFor(() => {
      expect(trigger().disabled).toBe(false);
    });
    expect(storedValue(container)).toBe('OLD-1');
    expect(screen.queryByRole('alert')).toBeNull();

    fireEvent.click(trigger());
    await waitFor(() => {
      expect(storedValue(container)).toBe('NEW-2');
    });
    expect(attempts).toBe(2);
  });

  it('states a rejected scan, links it to the entry and keeps manual entry usable', async () => {
    const container = mount({
      initial: 'OLD-1',
      actions: { scanBarcode: async () => Promise.reject(new Error('camera unavailable')) },
    });
    fireEvent.click(trigger());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(ENGLISH.barcodeFailed());
    // The host's own reason is stated apart from the catalogue sentence, not swallowed.
    expect(alert.textContent).toContain('camera unavailable');
    const input = entry(container);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect((input.getAttribute('aria-describedby') ?? '').split(' ')).toContain(alert.id);
    // A failed scan is not a dead control: the stored code stands and typing still writes.
    expect(storedValue(container)).toBe('OLD-1');
    fireEvent.change(input, { target: { value: 'MANUAL-3' } });
    expect(storedValue(container)).toBe('MANUAL-3');
    // The instruction to enter the code by hand stops being true once the reader has.
    expect(screen.queryByRole('alert')).toBeNull();
    expect(trigger().disabled).toBe(false);
  });

  it('uses the current locale when a pending scan fails', async () => {
    const pending = Promise.withResolvers<string | undefined>();
    const actions: HostActions = { scanBarcode: () => pending.promise };
    const surface = (locale: 'en' | 'de'): ReactElement => (
      <FormCopyContext.Provider value={formCopy(locale)}>
        <HostActionsContext.Provider value={actions}>
          <FormProvider
            compiled={FIXTURE_SCHEMA}
            initialValues={{ f_value: 'OLD-1' }}
            access={[{ fieldId: 'f_value', access: 'read_write' }]}
            idPrefix="contract"
            idFactory={seededIdFactory('contract')}
          >
            <RenderedForm
              fields={FIXTURE_SCHEMA.fields}
              translate={(key) => (key === 'l.value' ? 'Serial number' : key)}
              locale={locale}
            />
          </FormProvider>
        </HostActionsContext.Provider>
      </FormCopyContext.Provider>
    );
    const view = render(surface('en'));
    fireEvent.click(screen.getByRole('button', { name: ENGLISH.scanBarcode('Serial number') }));
    view.rerender(surface('de'));

    pending.reject(new Error('camera unavailable'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(formCopy('de').barcodeFailed());
    expect(alert.textContent).not.toContain(ENGLISH.barcodeFailed());
    expect(alert.textContent).toContain('camera unavailable');
  });

  it('states a synchronous throw without escaping the handler or locking out a retry', async () => {
    let attempts = 0;
    const container = mount({
      actions: {
        scanBarcode: () => {
          attempts += 1;
          if (attempts === 1) throw new Error('no scanner attached');
          return Promise.resolve('NEW-2');
        },
      },
    });
    fireEvent.click(trigger());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(ENGLISH.barcodeFailed());
    expect(alert.textContent).toContain('no scanner attached');
    expect(trigger().disabled).toBe(false);
    fireEvent.change(entry(container), { target: { value: 'MANUAL-4' } });
    expect(storedValue(container)).toBe('MANUAL-4');

    fireEvent.click(trigger());
    await waitFor(() => {
      expect(storedValue(container)).toBe('NEW-2');
    });
    expect(attempts).toBe(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps a failure through a cancelled retry and clears it when a later scan succeeds', async () => {
    let attempts = 0;
    const container = mount({
      initial: 'OLD-1',
      actions: {
        scanBarcode: () => {
          attempts += 1;
          if (attempts === 1) return Promise.reject(new Error('lens dirty'));
          return Promise.resolve(attempts === 2 ? undefined : 'NEW-2');
        },
      },
    });
    fireEvent.click(trigger());
    await screen.findByRole('alert');

    fireEvent.click(trigger());
    await waitFor(() => {
      expect(trigger().disabled).toBe(false);
    });
    expect(attempts).toBe(2);
    expect(storedValue(container)).toBe('OLD-1');
    expect(screen.getByRole('alert').textContent).toContain('lens dirty');

    fireEvent.click(trigger());
    await waitFor(() => {
      expect(storedValue(container)).toBe('NEW-2');
    });
    expect(attempts).toBe(3);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(entry(container).getAttribute('aria-invalid')).toBe('false');
  });

  it('ignores a second trigger while one scan is in flight', async () => {
    const pending = Promise.withResolvers<string | undefined>();
    const scanBarcode = vi.fn((_fieldId: string, _request?: BarcodeScanRequest) => pending.promise);
    mount({ actions: { scanBarcode } });
    const button = trigger();
    // Two triggers dispatched in one task, before the busy render can remove the pressability:
    // a host facade that forwards a hardware key and a camera button does exactly this.
    act(() => {
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(scanBarcode).toHaveBeenCalledTimes(1);
    pending.resolve('NEW-2');
    await waitFor(() => {
      expect(button.disabled).toBe(false);
    });
    // A settled scan does not lock the control: the reader may scan again.
    fireEvent.click(button);
    expect(scanBarcode).toHaveBeenCalledTimes(2);
  });

  it('ignores a settlement after the control switches to another barcode binding', async () => {
    const first = schemaFor('barcode', FIXTURE, { required: false });
    const declaration = first.fields[0];
    if (declaration === undefined) throw new Error('the switch fixture has no first field');
    const other = { ...declaration, fieldId: 'f_other' };
    const schema: CompiledSchema = {
      ...first,
      schemaId: 'barcode_binding_switch',
      fields: [declaration, other],
    };
    const pending = Promise.withResolvers<string | undefined>();
    const actions: HostActions = { scanBarcode: () => pending.promise };
    const surface = (fieldId: string): ReactElement => (
      <HostActionsContext.Provider value={actions}>
        <FormProvider
          compiled={schema}
          initialValues={{ f_value: 'OLD-1', f_other: 'OTHER-2' }}
          access={[
            { fieldId: 'f_value', access: 'read_write' },
            { fieldId: 'f_other', access: 'read_write' },
          ]}
          idPrefix="contract"
          idFactory={seededIdFactory('contract')}
        >
          <Control node={barcodeNode(schema, fieldId)} translate={(key) => key} />
          <FieldValueReader />
        </FormProvider>
      </HostActionsContext.Provider>
    );
    const view = render(surface('f_value'));
    fireEvent.click(trigger());
    view.rerender(surface('f_other'));
    expect(view.container.querySelector('input')?.value).toBe('OTHER-2');

    pending.resolve('LATE-5');
    await pending.promise;
    await Promise.resolve();
    expect(storedValue(view.container)).toBe('OLD-1');
    expect(view.container.querySelector('input')?.value).toBe('OTHER-2');
  });
});

describe('a keystroke the session refuses', () => {
  it('states the refusal instead of snapping back silently', () => {
    const { container, handle } = mountRevocable();
    const input = entry(container);
    // Access is revoked between the render that offered the entry and the keystroke that
    // answers it, so the engine refuses the write the open control attempted.
    act(() => {
      if (handle.current === undefined) throw new Error('the session handle was not captured');
      handle.current.setAccess(READ_ONLY);
      fireEvent.change(input, { target: { value: 'MANUAL-6' } });
    });
    expect(storedValue(container)).toBe('OLD-1');
    const alert = container.querySelector('[data-write="refused"]');
    expect(alert?.textContent).toContain(ENGLISH.writeRefused());
    expect(container.querySelector('[data-write-detail]')?.textContent).toContain('ACCESS_DENIED');
  });
});

describe('a scan whose write access is revoked while it is in flight', () => {
  it('keeps the record unchanged and states the refusal on the read-only entry', async () => {
    const pending = Promise.withResolvers<string | undefined>();
    const { container, handle } = mountRevocable({ scanBarcode: () => pending.promise });
    fireEvent.click(trigger());
    act(() => {
      if (handle.current === undefined) throw new Error('the session handle was not captured');
      handle.current.setAccess(READ_ONLY);
    });
    expect(entry(container).readOnly).toBe(true);
    expect(scanTrigger()).toBeNull();

    pending.resolve('LATE-5');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(ENGLISH.writeRefused());
    expect(storedValue(container)).toBe('OLD-1');
    expect(entry(container).value).toBe('OLD-1');
  });
});

describe('a scan whose record resets while it is in flight', () => {
  it('writes neither the fresh record nor its entry when the old scan settles', async () => {
    const pending = Promise.withResolvers<string | undefined>();
    const { container, handle } = mountRevocable({ scanBarcode: () => pending.promise });
    fireEvent.click(trigger());
    act(() => {
      handle.current?.reset({ f_value: 'OLD-1' });
    });

    await act(async () => {
      pending.resolve('LATE-5');
      await pending.promise;
    });

    expect(storedValue(container)).toBe('OLD-1');
    expect(entry(container).value).toBe('OLD-1');
  });
});

describe('a scan that settles after its control unmounted', () => {
  it('writes neither the record nor the state it no longer has', async () => {
    const pending = Promise.withResolvers<string | undefined>();
    const scanBarcode = vi.fn(() => pending.promise);
    // The value reader lives beside the session, so a late write would still be visible here.
    const { container } = render(<UnmountableBarcode actions={{ scanBarcode }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Scan barcode for Serial number' }));
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(container.querySelector('[data-binding="f_value"] input')).toBeNull();
    expect(scanBarcode).toHaveBeenCalledTimes(1);

    pending.resolve('LATE-5');
    await pending.promise;
    // One further turn of the microtask queue, so the settlement's own work has run.
    await Promise.resolve();
    expect(storedValue(container)).toBeNull();
  });
});

/** The same public Control slot, rebound without a key as a host may do when its selection changes. */
function barcodeNode(schema: CompiledSchema, fieldId: string): RenderControlNode {
  const node = renderLayout({
    layout: [{ kind: 'field', nodeId: 'selected', fieldId, colSpan: 1, visible: true }],
    fields: schema.fields,
    translate: (key) => key,
  })[0];
  if (node?.kind !== 'field') throw new Error('the switch fixture painted no barcode control');
  return node;
}

/**
 * A form whose barcode control can be taken off the page while its session stays mounted.
 *
 * The value reader stays beside the session, so a value written by a settlement that arrives after the
 * control unmounted is visible rather than merely silent.
 */
function UnmountableBarcode({ actions }: { readonly actions: HostActions }): ReactElement {
  const [shown, setShown] = useState(true);
  return (
    <HostActionsContext.Provider value={actions}>
      <FormProvider
        compiled={FIXTURE_SCHEMA}
        initialValues={{ f_value: null }}
        access={[{ fieldId: 'f_value', access: 'read_write' }]}
        idPrefix="contract"
        idFactory={seededIdFactory('contract')}
      >
        <button type="button" onClick={() => setShown(false)}>
          Hide
        </button>
        {shown ? (
          <RenderedForm
            fields={FIXTURE_SCHEMA.fields}
            translate={(key) => (key === 'l.value' ? 'Serial number' : key)}
            locale="en"
          />
        ) : null}
        <FieldValueReader />
      </FormProvider>
    </HostActionsContext.Provider>
  );
}

/** The record the session holds, read through the binding while the control is gone. */
function FieldValueReader(): ReactElement {
  const field = useField('f_value');
  return <output data-testid="value">{canonicalizeRestricted(field.value ?? null)}</output>;
}

const READ_WRITE: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };
const READ_ONLY: AccessOverlay = { accessVersion: 2, defaultAccess: 'read_only', rules: [] };

/** A mutable slot the session handle lands in, so a test can drive access itself. */
interface HandleRef {
  current: FormHandle | undefined;
}

/** The session handle, so the refusal case can move access without a provider prop. */
function Capture({ targetRef }: { readonly targetRef: HandleRef }): null {
  const handle = useFormHandle();
  useLayoutEffect(() => {
    handle.setAccess(READ_WRITE);
    targetRef.current = handle;
  }, [handle, targetRef]);
  return null;
}

/** The barcode field in a session whose access the test can revoke mid-interaction. */
function mountRevocable(actions?: HostActions): {
  readonly container: HTMLElement;
  readonly handle: HandleRef;
} {
  const handle: HandleRef = { current: undefined };
  const form = (
    <FormProvider
      compiled={FIXTURE_SCHEMA}
      initialValues={{ f_value: 'OLD-1' }}
      idPrefix="contract"
      idFactory={seededIdFactory('contract')}
    >
      <RenderedForm
        fields={FIXTURE_SCHEMA.fields}
        translate={(key) => (key === 'l.value' ? 'Serial number' : key)}
        locale="en"
      />
      <FieldValueReader />
      <Capture targetRef={handle} />
    </FormProvider>
  );
  const { container } = render(
    actions === undefined ? (
      form
    ) : (
      <HostActionsContext.Provider value={actions}>{form}</HostActionsContext.Provider>
    ),
  );
  return { container, handle };
}

describe('the access branches a barcode preserves', () => {
  it('paints a masked value as the host stand-in, with no input and no trigger', () => {
    const container = mount({
      initial: 'SECRET',
      access: 'masked',
      maskedDisplay: '••••',
      actions: { scanBarcode: async () => 'X' },
    });
    const field = container.querySelector('[data-binding="f_value"]');
    expect(field?.querySelector('input')).toBeNull();
    expect(field?.querySelector('output')?.textContent).toContain('••••');
    expect(field?.textContent).not.toContain('SECRET');
    expect(scanTrigger()).toBeNull();
  });

  it('offers a blind manual entry and scan for a stored write-only value it may replace', () => {
    const container = mount({
      initial: 'SECRET',
      access: 'write_only',
      actions: { scanBarcode: async () => 'X' },
    });
    const field = container.querySelector('[data-binding="f_value"]');
    // The stored code is never painted: the reader gets an empty entry and may replace it blind.
    const input = entry(container);
    expect(input.value).toBe('');
    expect(field?.textContent).not.toContain('SECRET');
    expect(scanTrigger()).not.toBeNull();
  });

  it('keeps an unfillable stored write-only value static, with no trigger', () => {
    const { container } = mountControl('barcode', FIXTURE, {
      schema: schemaFor('barcode', FIXTURE, {
        required: false,
        rules: [
          {
            ruleId: 'r_blocked',
            kind: 'enabled',
            scope: 'field',
            fieldId: 'f_value',
            evaluateOn: 'client',
            expr: { kind: 'literal', domain: 'boolean', value: false },
          },
        ],
      }),
      initialValues: { f_value: 'SECRET' },
      translate: (key) => (key === 'l.value' ? 'Serial number' : key),
      actions: { scanBarcode: async () => 'X' },
      access: [{ fieldId: 'f_value', access: 'write_only' }],
    });
    const field = container.querySelector('[data-binding="f_value"]');
    expect(field?.querySelector('input')).toBeNull();
    expect(field?.querySelector('output')).not.toBeNull();
    expect(field?.textContent).not.toContain('SECRET');
    expect(scanTrigger()).toBeNull();
  });

  it('paints a computed binding with no input and no trigger', () => {
    const { container } = mountControl('barcode', FIXTURE, {
      schema: schemaFor('barcode', FIXTURE, {
        required: false,
        rules: [
          {
            ruleId: 'r_compute',
            kind: 'compute',
            scope: 'field',
            fieldId: 'f_value',
            evaluateOn: 'client',
            expr: { kind: 'literal', domain: 'string', value: 'AUTO' },
          },
        ],
      }),
      initialValues: { f_value: null },
      translate: (key) => (key === 'l.value' ? 'Serial number' : key),
      actions: { scanBarcode: async () => 'X' },
    });
    const field = container.querySelector('[data-binding="f_value"]');
    expect(field?.querySelector('input')).toBeNull();
    expect(field?.querySelector('output')?.textContent).toBe('AUTO');
    expect(scanTrigger()).toBeNull();
  });

  it('keeps a read-only entry with no trigger', () => {
    const container = mount({
      initial: 'OLD-1',
      access: 'read_only',
      actions: { scanBarcode: async () => 'X' },
    });
    expect(entry(container).readOnly).toBe(true);
    expect(scanTrigger()).toBeNull();
  });

  it('keeps a disabled entry with no trigger', () => {
    const { container } = mountControl('barcode', FIXTURE, {
      schema: schemaFor('barcode', FIXTURE, {
        required: false,
        rules: [
          {
            ruleId: 'r_disabled',
            kind: 'enabled',
            scope: 'field',
            fieldId: 'f_value',
            evaluateOn: 'client',
            expr: { kind: 'literal', domain: 'boolean', value: false },
          },
        ],
      }),
      initialValues: { f_value: 'OLD-1' },
      translate: (key) => (key === 'l.value' ? 'Serial number' : key),
      actions: { scanBarcode: async () => 'X' },
    });
    expect(entry(container).disabled).toBe(true);
    expect(scanTrigger()).toBeNull();
  });

  it('keeps a redacted read-only value as an entry with no trigger', () => {
    const container = mount({
      initial: 'OLD-1',
      access: 'read_only',
      redacted: true,
      actions: { scanBarcode: async () => 'X' },
    });
    expect(entry(container).readOnly).toBe(true);
    expect(scanTrigger()).toBeNull();
  });

  it('keeps a redacted writable value editable, with its trigger', () => {
    const container = mount({
      initial: 'OLD-1',
      redacted: true,
      actions: { scanBarcode: async () => 'NEW-2' },
    });
    expect(entry(container).readOnly).toBe(false);
    expect(scanTrigger()).not.toBeNull();
  });

  it('offers an empty write_only value for manual entry and scanning', async () => {
    const container = mount({
      initial: null,
      access: 'write_only',
      actions: { scanBarcode: async () => 'NEW-2' },
    });
    const input = entry(container);
    expect(input.readOnly).toBe(false);
    expect(input.disabled).toBe(false);
    const button = screen.getByRole('button', { name: ENGLISH.scanBarcode('Serial number') });
    fireEvent.click(button);
    await waitFor(() => {
      expect(storedValue(container)).toBe('NEW-2');
    });
  });
});

/** The scan the same empty `write_only` binding offers through the public `Control` slot. */
describe('the barcode control slot', () => {
  it('offers the scan on an empty write_only value, not only through the layout walk', () => {
    const schema = schemaFor('barcode', FIXTURE, { required: false });
    render(
      <HostActionsContext.Provider value={{ scanBarcode: async () => 'NEW-2' }}>
        <FormProvider
          compiled={schema}
          initialValues={{ f_value: null }}
          access={[{ fieldId: 'f_value', access: 'write_only' }]}
          idPrefix="control-slot"
          idFactory={seededIdFactory('control-slot')}
        >
          <Control
            node={barcodeNode(schema, 'f_value')}
            translate={(key) => (key === 'l.value' ? 'Serial number' : key)}
          />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    expect(
      screen.queryByRole('button', { name: ENGLISH.scanBarcode('Serial number') }),
    ).not.toBeNull();
  });
});

/**
 * The scan port is a JavaScript boundary, not a TypeScript one.
 *
 * `HostActions.scanBarcode` is declared `Promise<string | undefined>`, but a host facade written in
 * plain JavaScript answers with whatever it has: a duck-typed thenable that answers before it
 * returns, a thenable whose own `then` throws, or a bare value. Each must settle the control: a
 * decoded code, or the failure sentence. None may escape the event handler as an unhandled
 * rejection or leave the trigger busy for good. A rejection and a synchronous throw are pinned
 * above; a `null` answer has its own case ("refuses a malformed null answer").
 */
function hostileScan(answer: () => unknown): HostActions {
  // One assertion at the boundary the test is about: a JavaScript host states no promise type.
  const scanBarcode = (): Promise<string | undefined> => answer() as Promise<string | undefined>;
  return { scanBarcode };
}

describe('a scan answered by something that is not a promise', () => {
  it('settles a thenable that answers before returning', async () => {
    const container = mount({
      initial: 'OLD-1',
      actions: hostileScan(() => ({
        then: (onFulfilled: (value: unknown) => void) => {
          onFulfilled('SYNC-7');
        },
      })),
    });
    fireEvent.click(trigger());
    await waitFor(() => {
      expect(storedValue(container)).toBe('SYNC-7');
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(trigger().disabled).toBe(false);
  });

  it('states a thenable whose own `then` throws instead of escaping the handler', async () => {
    const container = mount({
      initial: 'OLD-1',
      actions: hostileScan(() => ({
        then: () => {
          throw new Error('facade exploded');
        },
      })),
    });
    fireEvent.click(trigger());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(ENGLISH.barcodeFailed());
    expect(alert.textContent).toContain('facade exploded');
    expect(storedValue(container)).toBe('OLD-1');
    expect(trigger().disabled).toBe(false);
  });

  it('refuses a bare value the port types as a promise', async () => {
    // A facade that forgot to wrap its answer in a promise returns the code itself. It is not a
    // decode on the settled path, and it may not reach the record.
    const container = mount({ initial: 'OLD-1', actions: hostileScan(() => 'CODE-1') });
    fireEvent.click(trigger());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(ENGLISH.barcodeFailed());
    expect(storedValue(container)).toBe('OLD-1');
    expect(trigger().disabled).toBe(false);
  });
});
