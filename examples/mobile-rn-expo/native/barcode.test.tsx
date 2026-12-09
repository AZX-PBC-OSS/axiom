import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { useState } from 'react';
import { FormProvider, renderLayout, seededIdFactory, useField } from '@azx-pbc/axiom-react';
import type { RenderControlNode, RenderTranslate } from '@azx-pbc/axiom-react';
import type {
  AccessEntry,
  CompiledField,
  CompiledRule,
  CompiledSchema,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import {
  Control,
  HostActionsContext,
  HostCopyContext,
  NativeThemeProvider,
  RenderedForm,
  createNativeTheme,
  hostCopy,
  theme,
} from '@azx-pbc/axiom-native';
import type { BarcodeScanRequest, HostActions } from '@azx-pbc/axiom-native';

/**
 * The barcode control on a device: the manual code, and the host's scan action beside it.
 *
 * `react-native` resolves to `react-native-web` for this lane (see `vitest.config.mts`), so the
 * package's own `BarcodeEntry` executes against the platform's `TextInput` and `Pressable` in
 * jsdom. Every value assertion reads the record through the session, and every async case settles
 * a promise the test owns, so a pending assertion is about the control's own transition rather
 * than about a timer.
 *
 * The access branches are pinned separately because they are the ones a scan trigger can break: a
 * masked value has no editable control at all, a stored `write_only` one keeps the entry and the
 * trigger without reading the stored text, a computed binding is a writer's, and a read-only,
 * disabled or redacted read-only binding keeps its entry without a trigger.
 */

afterEach(cleanup);

const LABELS: Readonly<Record<string, string>> = {
  'l.code': 'Asset barcode',
  'l.next': 'Next field',
};
const translate: RenderTranslate = (key) => LABELS[key] ?? key;
const ENGLISH = hostCopy('en');

/** The barcode declaration every case mounts. */
const CODE: CompiledField = {
  fieldId: 'f_code',
  primitive: 'string',
  control: 'barcode',
  labelKey: 'l.code',
};

function schemaOf(rules: readonly CompiledRule[] = []): CompiledSchema {
  return {
    schemaId: 's_native_barcode',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [CODE],
    rules,
    layout: [
      {
        kind: 'section',
        titleKey: 'l.code',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_code', colSpan: 1 }],
      },
    ],
  };
}

/** The one schema re-rendered surfaces share, so their provider keeps the same session. */
const CODE_SCHEMA = schemaOf();

/** A barcode followed by another input, for the native return-key chain. */
const CHAIN_SCHEMA: CompiledSchema = {
  ...CODE_SCHEMA,
  schemaId: 's_native_barcode_chain',
  fields: [CODE, { fieldId: 'f_next', primitive: 'string', control: 'text', labelKey: 'l.next' }],
  layout: [
    {
      kind: 'section',
      titleKey: 'l.code',
      columns: 1,
      children: [
        { kind: 'field', fieldId: 'f_code', colSpan: 1 },
        { kind: 'field', fieldId: 'f_next', colSpan: 1 },
      ],
    },
  ],
};

/** The record the session holds for the barcode field, stated as canonical text. */
function FieldValueReader(): ReactElement {
  const field = useField('f_code');
  return <span data-testid="value">{JSON.stringify(field.value ?? null)}</span>;
}

interface MountOptions {
  readonly initial?: WireValue;
  readonly access?: AccessEntry['access'];
  readonly redacted?: boolean;
  readonly maskedDisplay?: Readonly<Record<string, string>>;
  readonly actions?: HostActions;
  readonly rules?: readonly CompiledRule[];
  readonly target?: number;
}

/** One barcode field in a session, painted through the device renderer. */
function surface(options: MountOptions): ReactElement {
  const schema = options.rules === undefined ? CODE_SCHEMA : schemaOf(options.rules);
  const form = (
    <FormProvider
      compiled={schema}
      initialValues={{ f_code: options.initial ?? null }}
      access={[{ fieldId: 'f_code', access: options.access ?? 'read_write' }]}
      idPrefix="barcode"
      idFactory={seededIdFactory('native-barcode')}
      {...(options.redacted === true ? { redacted: [{ fieldId: 'f_code' }] } : {})}
      {...(options.maskedDisplay === undefined ? {} : { maskedDisplay: options.maskedDisplay })}
    >
      <RenderedForm fields={schema.fields} translate={translate} />
      <FieldValueReader />
    </FormProvider>
  );
  const themed =
    options.target === undefined ? (
      form
    ) : (
      <NativeThemeProvider theme={createNativeTheme({ size: { target: options.target } })}>
        {form}
      </NativeThemeProvider>
    );
  return (
    <HostCopyContext.Provider value={ENGLISH}>
      {options.actions === undefined ? (
        themed
      ) : (
        <HostActionsContext.Provider value={options.actions}>{themed}</HostActionsContext.Provider>
      )}
    </HostCopyContext.Provider>
  );
}

function mount(options: MountOptions = {}): HTMLElement {
  return render(surface(options)).container;
}

function controlOf(): HTMLElement {
  return screen.getByTestId('control:f_code:');
}

function inputOf(): HTMLInputElement {
  const input = controlOf().querySelector('input');
  if (!(input instanceof HTMLInputElement)) {
    throw new Error('the barcode field painted no text entry');
  }
  return input;
}

/** The companion scan trigger, or `null` when the control offers none. */
function scanTrigger(): HTMLElement | null {
  return controlOf().querySelector('[role="button"]');
}

function triggerOrThrow(): HTMLElement {
  const trigger = scanTrigger();
  if (trigger === null) throw new Error('the barcode field painted no scan trigger');
  return trigger;
}

function scanStatus(): string {
  return screen.getByTestId('barcode-scanning:f_code:').textContent ?? '';
}

function failureAlert(): Element | null {
  return controlOf().querySelector('[role="alert"]');
}

function storedValue(): string {
  return screen.getByTestId('value').textContent ?? '';
}

/**
 * Presses the scan trigger after a previous scan settles, defensively flushing any pending React
 * effects so `react-native-web`'s `Pressable` has updated its responder state before the retry
 * click dispatches.
 */
async function pressScanRetry(trigger: HTMLElement): Promise<void> {
  await act(async () => {});
  fireEvent.click(trigger);
}

describe('a barcode with no host scan action', () => {
  it('keeps manual entry alone and writes the code the reader types', () => {
    mount({ initial: 'OLD-1' });
    const input = inputOf();
    // A symbology's code is case-bearing: the platform must not capitalise or correct it.
    expect(input.getAttribute('autocapitalize')).toBe('none');
    expect(input.getAttribute('autocorrect')).toBe('off');
    expect(input.getAttribute('aria-label')).toBe('Asset barcode');
    expect(input.readOnly).toBe(false);
    expect(scanTrigger()).toBeNull();
    expect(screen.queryByTestId('barcode-scanning:f_code:')).toBeNull();

    fireEvent.change(input, { target: { value: 'TR-4471' } });
    expect(JSON.parse(storedValue())).toBe('TR-4471');
  });
});

/** Mounts the two-field return-key chain with both bindings writable. */
function mountChain(): void {
  render(
    <HostCopyContext.Provider value={ENGLISH}>
      <FormProvider
        compiled={CHAIN_SCHEMA}
        initialValues={{ f_code: null, f_next: null }}
        access={[
          { fieldId: 'f_code', access: 'read_write' },
          { fieldId: 'f_next', access: 'read_write' },
        ]}
        idPrefix="barcode-chain"
        idFactory={seededIdFactory('native-barcode-chain')}
      >
        <RenderedForm fields={CHAIN_SCHEMA.fields} translate={translate} />
        <FieldValueReader />
      </FormProvider>
    </HostCopyContext.Provider>,
  );
}

/** The text entry the chain's second field painted. */
function nextInput(): HTMLInputElement {
  const next = screen.getByTestId('control:f_next:').querySelector('input');
  if (!(next instanceof HTMLInputElement)) throw new Error('the next field painted no entry');
  return next;
}

/**
 * Lets the tick `react-native-web` schedules after a single-line return-key submit run.
 *
 * `react-native-web@0.21.4` does not read `submitBehavior`, so a control that asks for a submit
 * without a blur behaves as if it asked for neither and the platform blurs the submitting entry
 * from a `setTimeout(…, 0)`. The form's own return-key chain has to survive that tick, so each
 * case below makes its final focus assertion after it. The platform's timer is queued during the
 * key handling and this one after it, and same-delay timers run in the order they were
 * queued, so resolving here means the platform's blur has already run: this is a boundary, not a
 * wait for a duration.
 */
async function afterSubmitTick(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe('the barcode keyboard-focus chain', () => {
  it('keeps the following field focused once the platform submit tick has run', async () => {
    mountChain();
    const barcode = inputOf();
    const next = nextInput();
    barcode.focus();
    fireEvent.keyDown(barcode, { key: 'Enter' });
    expect(document.activeElement).toBe(next);

    await afterSubmitTick();

    expect(document.activeElement).toBe(next);
  });

  it('leaves focus nowhere at the end of the chain, keeping the record it typed', async () => {
    mountChain();
    const barcode = inputOf();
    const next = nextInput();
    fireEvent.change(barcode, { target: { value: 'TR-4471' } });
    next.focus();
    fireEvent.keyDown(next, { key: 'Enter' });

    // The chain owns this blur on native, where `submitBehavior="submit"` suppresses the
    // platform's automatic one. Prove it before RNW's deferred default blur can mask a failure.
    expect(document.activeElement).toBe(document.body);

    await afterSubmitTick();

    expect(document.activeElement).toBe(document.body);
    expect(JSON.parse(storedValue())).toBe('TR-4471');
  });

  it('leaves focus nowhere when a lone barcode field has no following control', async () => {
    mount();
    const barcode = inputOf();
    barcode.focus();
    fireEvent.keyDown(barcode, { key: 'Enter' });

    await afterSubmitTick();

    expect(document.activeElement).toBe(document.body);
  });
});

describe('a barcode with a host scan action', () => {
  it('writes the decoded code in place of the one the reader typed', async () => {
    mount({ initial: 'OLD-1', actions: { scanBarcode: async () => 'NEW-2' } });
    fireEvent.click(triggerOrThrow());
    await waitFor(() => {
      expect(JSON.parse(storedValue())).toBe('NEW-2');
    });
    expect(inputOf().value).toBe('NEW-2');
    expect(failureAlert()).toBeNull();
  });

  it('refuses a malformed null answer instead of clearing the stored code', async () => {
    // A JavaScript host can cross this boundary without the TypeScript return contract. Null is
    // not one of the two cancellation spellings, and the record must not read it as an empty code.
    const answer = Promise.resolve(null) as unknown as Promise<string | undefined>;
    mount({ initial: 'OLD-1', actions: { scanBarcode: () => answer } });
    fireEvent.click(triggerOrThrow());
    await waitFor(() => {
      expect(scanStatus()).toBe('');
    });
    expect(JSON.parse(storedValue())).toBe('OLD-1');
    expect(failureAlert()?.textContent).toContain(ENGLISH.barcodeFailed());
  });

  it('names the field and its label in the scan request', async () => {
    const scanBarcode = vi.fn(async () => 'NEW-2');
    mount({ actions: { scanBarcode } });
    fireEvent.click(triggerOrThrow());
    await waitFor(() => {
      expect(scanBarcode).toHaveBeenCalledWith('f_code', {
        label: 'Asset barcode',
        signal: expect.any(AbortSignal),
      });
    });
  });

  it('states the scan in flight, then clears it on the answer', async () => {
    const pending = Promise.withResolvers<string | undefined>();
    mount({ initial: 'OLD-1', actions: { scanBarcode: () => pending.promise } });
    const trigger = triggerOrThrow();

    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-busy')).toBe('true');
    expect(trigger.getAttribute('aria-disabled')).toBe('true');
    expect(scanStatus()).toBe(ENGLISH.barcodeScanning());
    // The pending sentence is a live region the platform announces: the node is mounted empty
    // and filled, because a region that arrives together with its text is silent in some readers.
    expect(screen.getByTestId('barcode-scanning:f_code:').getAttribute('aria-live')).toBe('polite');

    pending.resolve('NEW-2');
    await waitFor(() => {
      expect(JSON.parse(storedValue())).toBe('NEW-2');
    });
    expect(scanStatus()).toBe('');
    expect(trigger.getAttribute('aria-busy')).toBe('false');
    expect(trigger.getAttribute('aria-disabled')).toBeNull();
  });

  it('treats an undefined answer as a cancel that keeps the code and permits a retry', async () => {
    let attempts = 0;
    const first = Promise.withResolvers<string | undefined>();
    mount({
      initial: 'OLD-1',
      actions: {
        scanBarcode: () => {
          attempts += 1;
          return attempts === 1 ? first.promise : Promise.resolve('NEW-2');
        },
      },
    });
    const trigger = triggerOrThrow();
    fireEvent.click(trigger);
    // The first answer settles on a promise this case owns, so the retry below is pressed only
    // after the first scan has really finished and the trigger is idle again.
    expect(trigger.getAttribute('aria-busy')).toBe('true');
    first.resolve(undefined);
    await waitFor(() => {
      expect(trigger.getAttribute('aria-busy')).toBe('false');
    });
    expect(scanStatus()).toBe('');
    expect(JSON.parse(storedValue())).toBe('OLD-1');
    expect(failureAlert()).toBeNull();

    await pressScanRetry(trigger);
    await waitFor(() => {
      expect(JSON.parse(storedValue())).toBe('NEW-2');
    });
    expect(attempts).toBe(2);
  });

  it('treats an empty answer as a cancel that keeps the code and permits a retry', async () => {
    let attempts = 0;
    const first = Promise.withResolvers<string | undefined>();
    mount({
      initial: 'OLD-1',
      actions: {
        scanBarcode: () => {
          attempts += 1;
          return attempts === 1 ? first.promise : Promise.resolve('NEW-2');
        },
      },
    });
    const trigger = triggerOrThrow();
    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-busy')).toBe('true');
    first.resolve('');
    await waitFor(() => {
      expect(trigger.getAttribute('aria-busy')).toBe('false');
    });
    expect(scanStatus()).toBe('');
    expect(JSON.parse(storedValue())).toBe('OLD-1');
    expect(failureAlert()).toBeNull();

    await pressScanRetry(trigger);
    await waitFor(() => {
      expect(JSON.parse(storedValue())).toBe('NEW-2');
    });
    expect(attempts).toBe(2);
  });

  it('states a rejected scan, keeps manual entry usable, and clears on a later success', async () => {
    let attempts = 0;
    mount({
      initial: 'OLD-1',
      actions: {
        scanBarcode: () => {
          attempts += 1;
          if (attempts === 1) return Promise.reject(new Error('camera unavailable'));
          return Promise.resolve('NEW-2');
        },
      },
    });
    fireEvent.click(triggerOrThrow());
    await waitFor(() => {
      expect(failureAlert()).not.toBeNull();
    });
    const alert = failureAlert();
    expect(alert?.textContent).toContain(ENGLISH.barcodeFailed());
    // The host's own reason is stated apart from the catalogue sentence, not swallowed.
    expect(alert?.textContent).toContain('camera unavailable');
    // Screen readers need an explicit live region on React Native because alert role alone does not announce.
    expect(alert?.getAttribute('aria-live')).toBe('assertive');
    // A failed scan is not a dead control: the stored code stands and typing still writes.
    expect(JSON.parse(storedValue())).toBe('OLD-1');
    const input = inputOf();
    if (alert === null || alert.id === '') {
      throw new Error('the scan failure has no id the entry can be described by');
    }
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect((input.getAttribute('aria-describedby') ?? '').split(' ')).toContain(alert.id);
    expect(input.readOnly).toBe(false);
    fireEvent.change(input, { target: { value: 'MANUAL-3' } });
    expect(JSON.parse(storedValue())).toBe('MANUAL-3');
    expect(triggerOrThrow().getAttribute('aria-busy')).toBe('false');
    // The instruction to enter the code by hand stops being true once the reader has.
    expect(failureAlert()).toBeNull();
    expect(input.getAttribute('aria-invalid')).not.toBe('true');
    expect(input.getAttribute('aria-describedby') ?? '').not.toContain(alert.id);

    await pressScanRetry(triggerOrThrow());
    await waitFor(() => {
      expect(JSON.parse(storedValue())).toBe('NEW-2');
    });
    expect(failureAlert()).toBeNull();
  });

  it('states a synchronous throw without escaping the handler or locking out a retry', async () => {
    let attempts = 0;
    mount({
      actions: {
        scanBarcode: () => {
          attempts += 1;
          if (attempts === 1) throw new Error('no scanner attached');
          return Promise.resolve('NEW-2');
        },
      },
    });
    fireEvent.click(triggerOrThrow());
    await waitFor(() => {
      expect(failureAlert()).not.toBeNull();
    });
    expect(failureAlert()?.textContent).toContain(ENGLISH.barcodeFailed());
    expect(failureAlert()?.textContent).toContain('no scanner attached');
    expect(scanStatus()).toBe('');
    expect(triggerOrThrow().getAttribute('aria-busy')).toBe('false');

    await pressScanRetry(triggerOrThrow());
    await waitFor(() => {
      expect(JSON.parse(storedValue())).toBe('NEW-2');
    });
    expect(attempts).toBe(2);
    expect(failureAlert()).toBeNull();
  });

  it('ignores a second trigger while one scan is in flight', async () => {
    const pending = Promise.withResolvers<string | undefined>();
    const scanBarcode = vi.fn((_fieldId: string, _request?: BarcodeScanRequest) => pending.promise);
    mount({ actions: { scanBarcode } });
    const trigger = triggerOrThrow();
    // Two presses dispatched in one task, before the busy render can take the pressability away:
    // a hardware key forwarded beside a camera button does exactly this.
    act(() => {
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(scanBarcode).toHaveBeenCalledTimes(1);
    pending.resolve('NEW-2');
    await waitFor(() => {
      expect(JSON.parse(storedValue())).toBe('NEW-2');
      expect(triggerOrThrow().getAttribute('aria-busy')).toBe('false');
    });
    // A settled scan does not lock the control: the reader may scan again.
    await pressScanRetry(triggerOrThrow());
    expect(scanBarcode).toHaveBeenCalledTimes(2);
  });

  it('does not overwrite a newer manual edit when the pending scan settles', async () => {
    const pending = Promise.withResolvers<string | undefined>();
    mount({ initial: 'OLD-1', actions: { scanBarcode: () => pending.promise } });
    fireEvent.click(triggerOrThrow());
    fireEvent.change(inputOf(), { target: { value: 'MANUAL-3' } });
    expect(JSON.parse(storedValue())).toBe('MANUAL-3');

    pending.resolve('LATE-5');
    await waitFor(() => {
      expect(scanStatus()).toBe('');
    });
    expect(JSON.parse(storedValue())).toBe('MANUAL-3');
    expect(inputOf().value).toBe('MANUAL-3');
  });

  it('does not resurrect a stale failure after a newer manual edit', async () => {
    const pending = Promise.withResolvers<string | undefined>();
    mount({ initial: 'OLD-1', actions: { scanBarcode: () => pending.promise } });
    fireEvent.click(triggerOrThrow());
    fireEvent.change(inputOf(), { target: { value: 'MANUAL-3' } });

    pending.reject(new Error('late camera failure'));
    await waitFor(() => {
      expect(scanStatus()).toBe('');
    });
    expect(JSON.parse(storedValue())).toBe('MANUAL-3');
    expect(failureAlert()).toBeNull();
  });

  it('gives the entry and the trigger at least the theme touch target', () => {
    mount({ actions: { scanBarcode: async () => 'X' } });
    expect(theme.size.target).toBeGreaterThanOrEqual(44);
    const input = inputOf();
    const trigger = triggerOrThrow();
    expect(Number.parseFloat(getComputedStyle(input).minHeight)).toBeGreaterThanOrEqual(44);
    expect(Number.parseFloat(getComputedStyle(trigger).minHeight)).toBeGreaterThanOrEqual(44);
    expect(Number.parseFloat(getComputedStyle(trigger).minWidth)).toBeGreaterThanOrEqual(44);
  });

  it('honours a theme override on the entry and the trigger', () => {
    mount({ actions: { scanBarcode: async () => 'X' }, target: 48 });
    expect(Number.parseFloat(getComputedStyle(inputOf()).minHeight)).toBeGreaterThanOrEqual(48);
    expect(Number.parseFloat(getComputedStyle(triggerOrThrow()).minHeight)).toBeGreaterThanOrEqual(
      48,
    );
    expect(Number.parseFloat(getComputedStyle(triggerOrThrow()).minWidth)).toBeGreaterThanOrEqual(
      48,
    );
  });
});

describe('a scan whose write access is revoked while it is in flight', () => {
  it('keeps the record unchanged and states the refusal on the read-only entry', async () => {
    const pending = Promise.withResolvers<string | undefined>();
    const actions: HostActions = { scanBarcode: () => pending.promise };
    const view = render(surface({ initial: 'OLD-1', actions }));
    fireEvent.click(triggerOrThrow());
    view.rerender(surface({ initial: 'OLD-1', access: 'read_only', actions }));
    expect(inputOf().readOnly).toBe(true);
    expect(scanTrigger()).toBeNull();

    pending.resolve('LATE-5');
    await waitFor(() => {
      expect(failureAlert()).not.toBeNull();
    });
    expect(failureAlert()?.textContent).toBe(ENGLISH.notEditable('Asset barcode', 'read_only'));
    expect(JSON.parse(storedValue())).toBe('OLD-1');
    expect(inputOf().value).toBe('OLD-1');
  });
});

describe('a scan that settles after its control unmounted', () => {
  it('writes neither the record nor the state it no longer has', async () => {
    const pending = Promise.withResolvers<string | undefined>();
    const scanBarcode = vi.fn(() => pending.promise);
    render(<UnmountableBarcode actions={{ scanBarcode }} />);
    fireEvent.click(screen.getByRole('button', { name: ENGLISH.scanBarcode('Asset barcode') }));
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(screen.queryByTestId('control:f_code:')).toBeNull();
    expect(scanBarcode).toHaveBeenCalledTimes(1);

    pending.resolve('LATE-5');
    await pending.promise;
    // One further turn of the microtask queue, so the settlement's own work has run.
    await Promise.resolve();
    expect(storedValue()).toBe('null');
  });
});

/**
 * A form whose barcode control can be taken off the screen while its session stays mounted.
 *
 * The value reader stays beside the session, so a value written by a settlement that arrives after the
 * control unmounted is visible rather than merely silent.
 */
function UnmountableBarcode({ actions }: { readonly actions: HostActions }): ReactElement {
  const [shown, setShown] = useState(true);
  return (
    <HostCopyContext.Provider value={ENGLISH}>
      <HostActionsContext.Provider value={actions}>
        <FormProvider
          compiled={CODE_SCHEMA}
          initialValues={{ f_code: null }}
          access={[{ fieldId: 'f_code', access: 'read_write' }]}
          idPrefix="barcode"
          idFactory={seededIdFactory('native-barcode')}
        >
          <button type="button" onClick={() => setShown(false)}>
            Hide
          </button>
          {shown ? <RenderedForm fields={CODE_SCHEMA.fields} translate={translate} /> : null}
          <FieldValueReader />
        </FormProvider>
      </HostActionsContext.Provider>
    </HostCopyContext.Provider>
  );
}

/** The typed render node one barcode binding paints, for a host that rebinds a `Control` slot. */
function barcodeNode(schema: CompiledSchema, fieldId: string): RenderControlNode {
  const [node] = renderLayout({
    layout: [{ kind: 'field', nodeId: 'selected', fieldId, colSpan: 1, visible: true }],
    fields: schema.fields,
    translate,
  });
  if (node?.kind !== 'field') throw new Error('the rebind fixture painted no barcode control');
  return node;
}

describe('a barcode control rebound to another binding', () => {
  it('ignores a settlement for the binding it no longer shows', async () => {
    const declaration = CODE;
    const schema: CompiledSchema = {
      ...schemaOf(),
      schemaId: 's_native_barcode_rebind',
      fields: [declaration, { ...declaration, fieldId: 'f_other' }],
    };
    const pending = Promise.withResolvers<string | undefined>();
    const actions: HostActions = { scanBarcode: () => pending.promise };
    const surface = (fieldId: string): ReactElement => (
      <HostCopyContext.Provider value={ENGLISH}>
        <HostActionsContext.Provider value={actions}>
          <FormProvider
            compiled={schema}
            initialValues={{ f_code: 'OLD-1', f_other: 'OTHER-2' }}
            access={[
              { fieldId: 'f_code', access: 'read_write' },
              { fieldId: 'f_other', access: 'read_write' },
            ]}
            idPrefix="barcode"
            idFactory={seededIdFactory('native-barcode')}
          >
            <Control node={barcodeNode(schema, fieldId)} translate={translate} />
            <PairValueReader />
          </FormProvider>
        </HostActionsContext.Provider>
      </HostCopyContext.Provider>
    );
    const view = render(surface('f_code'));
    fireEvent.click(screen.getByRole('button', { name: ENGLISH.scanBarcode('Asset barcode') }));
    view.rerender(surface('f_other'));
    const rebound = screen.getByTestId('control:f_other:').querySelector('input');
    if (!(rebound instanceof HTMLInputElement)) {
      throw new Error('the rebound binding painted no entry');
    }
    expect(rebound.value).toBe('OTHER-2');

    pending.resolve('LATE-5');
    await pending.promise;
    // One further turn of the microtask queue, so the settlement's own work has run.
    await Promise.resolve();
    expect(screen.getByTestId('value:f_code').textContent).toBe('"OLD-1"');
    expect(screen.getByTestId('value:f_other').textContent).toBe('"OTHER-2"');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

/** Both barcode bindings, read through their sessions while the control shows one of them. */
function PairValueReader(): ReactElement {
  const code = useField('f_code');
  const other = useField('f_other');
  return (
    <>
      <span data-testid="value:f_code">{JSON.stringify(code.value ?? null)}</span>
      <span data-testid="value:f_other">{JSON.stringify(other.value ?? null)}</span>
    </>
  );
}

describe('the access branches a barcode preserves', () => {
  it('paints a masked value as the host stand-in, with no entry and no trigger', () => {
    mount({
      initial: 'SECRET',
      access: 'masked',
      maskedDisplay: { f_code: '••••' },
      actions: { scanBarcode: async () => 'X' },
    });
    expect(controlOf().querySelector('input')).toBeNull();
    expect(controlOf().textContent).toContain('••••');
    expect(controlOf().textContent).not.toContain('SECRET');
    expect(scanTrigger()).toBeNull();
  });

  it('keeps manual entry and scanning for a stored write-only code without reading it', async () => {
    mount({
      initial: 'SECRET',
      access: 'write_only',
      redacted: true,
      actions: { scanBarcode: async () => 'NEW-2' },
    });
    const input = inputOf();
    expect(input.readOnly).toBe(false);
    expect(input.value).toBe('');
    expect(controlOf().textContent).not.toContain('SECRET');
    expect(controlOf().textContent).toContain('The server did not send this value.');
    fireEvent.click(triggerOrThrow());
    await waitFor(() => {
      expect(JSON.parse(storedValue())).toBe('NEW-2');
    });
    expect(controlOf().textContent).not.toContain('The server did not send this value.');
  });

  it('paints a computed binding with no entry and no trigger', () => {
    mount({
      actions: { scanBarcode: async () => 'X' },
      rules: [
        {
          ruleId: 'r_compute',
          kind: 'compute',
          scope: 'field',
          fieldId: 'f_code',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'string', value: 'AUTO' },
        },
      ],
    });
    expect(controlOf().querySelector('input')).toBeNull();
    expect(controlOf().textContent).toContain('AUTO');
    expect(scanTrigger()).toBeNull();
  });

  it('keeps a read-only entry with no trigger', () => {
    mount({
      initial: 'OLD-1',
      access: 'read_only',
      actions: { scanBarcode: async () => 'X' },
    });
    expect(inputOf().readOnly).toBe(true);
    expect(scanTrigger()).toBeNull();
  });

  it('keeps a disabled entry with no trigger', () => {
    mount({
      initial: 'OLD-1',
      actions: { scanBarcode: async () => 'X' },
      rules: [
        {
          ruleId: 'r_disabled',
          kind: 'enabled',
          scope: 'field',
          fieldId: 'f_code',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: false },
        },
      ],
    });
    expect(inputOf().readOnly).toBe(true);
    expect(scanTrigger()).toBeNull();
  });

  it('offers an empty write-only value for manual entry and scanning', async () => {
    mount({ access: 'write_only', actions: { scanBarcode: async () => 'NEW-2' } });
    expect(inputOf().readOnly).toBe(false);
    fireEvent.click(triggerOrThrow());
    await waitFor(() => {
      expect(JSON.parse(storedValue())).toBe('NEW-2');
    });
  });

  it('keeps a redacted read-only value as an entry with no trigger', () => {
    mount({
      initial: 'OLD-1',
      access: 'read_only',
      redacted: true,
      actions: { scanBarcode: async () => 'X' },
    });
    expect(inputOf().readOnly).toBe(true);
    expect(scanTrigger()).toBeNull();
  });

  it('keeps a redacted writable value editable, with its trigger', () => {
    mount({
      initial: 'OLD-1',
      redacted: true,
      actions: { scanBarcode: async () => 'NEW-2' },
    });
    expect(inputOf().readOnly).toBe(false);
    expect(scanTrigger()).not.toBeNull();
  });
});
