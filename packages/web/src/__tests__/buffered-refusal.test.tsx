// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import type {
  AccessOverlay,
  CompiledField,
  CompiledMessage,
  CompiledSchema,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory, useField, useFormHandle } from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';
import { RenderedForm, formCopy } from '@azx-pbc/axiom-web';

/**
 * A refused write must not escape a buffered control's handler.
 *
 * `useBufferedInput` calls `field.setValue` itself, so its `setText` is the one write path in the
 * web layer that does not pass through `writeTo`. When the session refuses the value — access was
 * revoked between the render that offered the control and the keystroke that answers it — the
 * engine's `WriteRefusedError` was thrown out of the DOM handler. The web layer now absorbs it and
 * paints the refusal beside the control, leaving the stored value untouched.
 *
 * The access change and the interaction happen inside one `act` scope: that is the reported race,
 * where the control on screen still offers the interaction while the session has already moved on.
 */

afterEach(cleanup);

const MESSAGES: Readonly<Record<string, Readonly<Record<string, CompiledMessage>>>> = {
  'l.value': {
    en: { source: 'Value', nodes: [{ kind: 'content', value: 'Value' }], locale: 'en' },
  },
  'l.section': {
    en: { source: 'Record', nodes: [{ kind: 'content', value: 'Record' }], locale: 'en' },
  },
};

const READ_WRITE: AccessOverlay = { accessVersion: 1, defaultAccess: 'read_write', rules: [] };
const READ_ONLY: AccessOverlay = { accessVersion: 2, defaultAccess: 'read_only', rules: [] };

interface HandleRef {
  current: FormHandle | undefined;
}

/** The session handle, so a test can move access without a provider prop. */
function Capture({ targetRef }: { readonly targetRef: HandleRef }): null {
  const handle = useFormHandle();
  useLayoutEffect(() => {
    // A provider with no access prop opens fail-closed; the grant is this session's own.
    handle.setAccess(READ_WRITE);
    targetRef.current = handle;
  }, [handle, targetRef]);
  return null;
}

function Probe(): ReactElement {
  const field = useField('f_value');
  return <output data-testid="value">{canonicalizeRestricted(field.value ?? null)}</output>;
}

function stored(container: HTMLElement): WireValue {
  const probe = container.querySelector('[data-testid="value"]');
  if (probe === null) throw new Error('no value probe');
  return JSON.parse(probe.textContent ?? 'null') as WireValue;
}

function mount(
  field: CompiledField,
  initial: WireValue,
): { container: HTMLElement; handle: HandleRef } {
  const compiled: CompiledSchema = {
    schemaId: `refusal_${field.control}`,
    schemaVersion: 1,
    exprVersion: 1,
    fields: [field],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: [{ kind: 'field', fieldId: field.fieldId, colSpan: 1 }],
      },
    ],
    messages: MESSAGES,
  };
  const handle: HandleRef = { current: undefined };
  const { container } = render(
    <FormProvider
      compiled={compiled}
      initialValues={{ f_value: initial }}
      idPrefix="refusal"
      idFactory={seededIdFactory('refusal')}
    >
      <RenderedForm fields={compiled.fields} translate={(key) => key} />
      <Probe />
      <Capture targetRef={handle} />
    </FormProvider>,
  );
  return { container, handle };
}

/** Revoke access and perform the interaction in one commit: the stale-DOM race. */
function revokeThen(handle: HandleRef, interact: () => void): void {
  act(() => {
    if (handle.current === undefined) throw new Error('the session handle was not captured');
    handle.current.setAccess(READ_ONLY);
    interact();
  });
}

const INTEGER: CompiledField = {
  fieldId: 'f_value',
  primitive: 'integer',
  control: 'integer',
  labelKey: 'l.value',
};

const QUANTITY: CompiledField = {
  fieldId: 'f_value',
  primitive: 'quantity',
  control: 'quantity',
  labelKey: 'l.value',
  units: ['sqm'],
  scale: 0,
};

function entry(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>('[data-binding="f_value"] input');
  if (input === null) throw new Error('no buffered entry');
  return input;
}

function refusal(container: HTMLElement): HTMLElement {
  const alert = container.querySelector<HTMLElement>('[data-write="refused"]');
  if (alert === null) throw new Error('the refusal was not painted');
  return alert;
}

describe('a buffered entry whose write the session refuses', () => {
  it('absorbs a refused keystroke and paints the reason beside it', () => {
    const { container, handle } = mount(INTEGER, 0);
    const input = entry(container);
    revokeThen(handle, () => {
      expect(() => fireEvent.change(input, { target: { value: '42' } })).not.toThrow();
    });
    expect(stored(container)).toBe(0);
    expect(input.value).toBe('0');
    expect(refusal(container).textContent).toBe(formCopy('en').writeRefused());
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect((input.getAttribute('aria-describedby') ?? '').split(' ')).toContain(
      refusal(container).id,
    );
  });

  it('absorbs a refused stepper click the same way', () => {
    const { container, handle } = mount(INTEGER, 0);
    const increase = screen.getByRole('button', { name: 'Increase l.value' });
    revokeThen(handle, () => {
      expect(() => fireEvent.click(increase)).not.toThrow();
    });
    expect(stored(container)).toBe(0);
    expect(refusal(container).textContent).toBe(formCopy('en').writeRefused());
  });

  it('absorbs a refused quantity amount the same way', () => {
    const { container, handle } = mount(QUANTITY, { value: '2', unit: 'sqm' });
    const amount = entry(container);
    revokeThen(handle, () => {
      expect(() => fireEvent.change(amount, { target: { value: '3' } })).not.toThrow();
    });
    expect(stored(container)).toEqual({ value: '2', unit: 'sqm' });
    expect(amount.value).toBe('2');
    expect(refusal(container).textContent).toBe(formCopy('en').writeRefused());
  });
});
