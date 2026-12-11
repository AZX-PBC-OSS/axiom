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
import {
  FormProvider,
  renderLayout,
  seededIdFactory,
  useField,
  useFormHandle,
} from '@azx-pbc/axiom-react';
import type { FormHandle, RenderControlNode } from '@azx-pbc/axiom-react';
import { Control, RenderedForm, formCopy } from '@azx-pbc/axiom-web';

/**
 * A refused write is reported beside its control, never thrown out of a handler.
 *
 * `useBufferedInput` calls `field.setValue` itself, so its `setText` is a write path this adapter
 * routes through the field's own refusal region. When the session refuses the value, because access
 * was revoked between the render that offered the control and the keystroke that answers it, the
 * engine's refusal was thrown out of the DOM handler. The web layer now absorbs it, paints the
 * host's sentence with the engine's own reason beside the control, and leaves the stored value
 * untouched. Every other family reports through the same region, and the table at the end of this
 * module holds each one to that contract.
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

function FieldValueReader(): ReactElement {
  const field = useField('f_value');
  return <output data-testid="value">{canonicalizeRestricted(field.value ?? null)}</output>;
}

function stored(container: HTMLElement): WireValue {
  const output = container.querySelector('[data-testid="value"]');
  if (output === null) throw new Error('no value output');
  return JSON.parse(output.textContent ?? 'null') as WireValue;
}

function schemaOf(fields: readonly CompiledField[]): CompiledSchema {
  const first = fields[0];
  if (first === undefined) throw new Error('a refusal fixture needs a field');
  return {
    schemaId: `refusal_${first.control}`,
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: fields.map((field) => ({ kind: 'field', fieldId: field.fieldId, colSpan: 1 })),
      },
    ],
    messages: MESSAGES,
  };
}

function mount(
  field: CompiledField,
  initial: WireValue,
): { container: HTMLElement; handle: HandleRef } {
  const compiled = schemaOf([field]);
  const handle: HandleRef = { current: undefined };
  const { container } = render(
    <FormProvider
      compiled={compiled}
      initialValues={{ f_value: initial }}
      idPrefix="refusal"
      idFactory={seededIdFactory('refusal')}
    >
      <RenderedForm fields={compiled.fields} translate={(key) => key} />
      <FieldValueReader />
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

/** The engine's own reason, painted under the host's sentence. */
function refusalDetail(container: HTMLElement): string {
  const detail = container.querySelector<HTMLElement>('[data-write-detail]');
  if (detail === null) throw new Error('the refusal stated no detail');
  return detail.textContent ?? '';
}

/** The localized sentence stands beside the engine detail; neither replaces the other. */
function expectPaintedRefusal(container: HTMLElement): void {
  expect(container.querySelectorAll('[data-write="refused"]')).toHaveLength(1);
  expect(refusal(container).textContent).toContain(formCopy('en').writeRefused());
  expect(refusalDetail(container)).toContain('ACCESS_DENIED');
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
    expectPaintedRefusal(container);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect((input.getAttribute('aria-describedby') ?? '').split(' ')).toContain(
      refusal(container).id,
    );
  });

  it('clears the refusal when a later write is accepted', () => {
    const { container, handle } = mount(INTEGER, 0);
    const input = entry(container);
    revokeThen(handle, () => {
      fireEvent.change(input, { target: { value: '42' } });
    });
    expectPaintedRefusal(container);

    act(() => {
      handle.current?.setAccess({ ...READ_WRITE, accessVersion: 3 });
      fireEvent.change(input, { target: { value: '43' } });
    });
    expect(stored(container)).toBe(43);
    expect(container.querySelector('[data-write="refused"]')).toBeNull();
    expect(input.getAttribute('aria-invalid')).toBe('false');
  });

  it('clears the refusal when the record is reset', () => {
    const { container, handle } = mount(INTEGER, 0);
    const input = entry(container);
    revokeThen(handle, () => {
      fireEvent.change(input, { target: { value: '42' } });
    });
    expectPaintedRefusal(container);

    act(() => {
      handle.current?.reset({ f_value: 0 });
    });
    expect(stored(container)).toBe(0);
    expect(container.querySelector('[data-write="refused"]')).toBeNull();
  });

  it('absorbs a refused stepper click the same way', () => {
    const { container, handle } = mount(INTEGER, 0);
    const increase = screen.getByRole('button', { name: 'Increase l.value' });
    revokeThen(handle, () => {
      expect(() => fireEvent.click(increase)).not.toThrow();
    });
    expect(stored(container)).toBe(0);
    expectPaintedRefusal(container);
  });

  it('absorbs a refused quantity amount the same way', () => {
    const { container, handle } = mount(QUANTITY, { value: '2', unit: 'sqm' });
    const amount = entry(container);
    revokeThen(handle, () => {
      expect(() => fireEvent.change(amount, { target: { value: '3' } })).not.toThrow();
    });
    expect(stored(container)).toEqual({ value: '2', unit: 'sqm' });
    expect(amount.value).toBe('2');
    expectPaintedRefusal(container);
  });
});

/**
 * One contract for every control family: a write the session refuses is reported where the reader
 * looks, with the host's sentence and the engine's own reason, and an accepted write clears it.
 *
 * Each case enters a value through the affordance the family paints and then revokes access, so
 * the interaction meets a session that has moved on while the control on screen still offers it.
 */
interface RefusalCase {
  readonly label: string;
  readonly field: CompiledField;
  readonly initial: WireValue;
  /** Opens a dependent affordance before access is revoked. */
  readonly prepare?: (container: HTMLElement) => void;
  readonly interact: (container: HTMLElement) => void;
}

function scoped<T extends Element>(container: HTMLElement, selector: string): T {
  const found = container.querySelector<T>(selector);
  if (found === null) throw new Error(`no element for ${selector}`);
  return found;
}

const REFUSAL_CASES: readonly RefusalCase[] = [
  {
    label: 'text',
    field: { fieldId: 'f_value', primitive: 'string', control: 'text', labelKey: 'l.value' },
    initial: '',
    interact: (container) =>
      fireEvent.change(scoped<HTMLInputElement>(container, '[data-binding="f_value"] input'), {
        target: { value: 'typed' },
      }),
  },
  {
    label: 'boolean',
    field: { fieldId: 'f_value', primitive: 'boolean', control: 'checkbox', labelKey: 'l.value' },
    initial: false,
    interact: (container) =>
      fireEvent.click(scoped(container, '[data-binding="f_value"] input[type="checkbox"]')),
  },
  {
    label: 'choice',
    field: {
      fieldId: 'f_value',
      primitive: 'string',
      control: 'select',
      labelKey: 'l.value',
      options: [
        { code: 'a', labelKey: 'l.value' },
        { code: 'b', labelKey: 'l.value' },
      ],
    },
    initial: 'a',
    interact: (container) =>
      fireEvent.change(scoped(container, '[data-binding="f_value"] select'), {
        target: { value: 'b' },
      }),
  },
  {
    label: 'rank',
    field: {
      fieldId: 'f_value',
      primitive: 'array',
      control: 'rank',
      labelKey: 'l.value',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'string' },
      options: [
        { code: 'a', labelKey: 'l.value' },
        { code: 'b', labelKey: 'l.value' },
      ],
    },
    initial: ['a'],
    interact: (container) =>
      fireEvent.change(scoped(container, 'select.ax-control--rank'), { target: { value: '0' } }),
  },
  {
    label: 'slider',
    field: {
      fieldId: 'f_value',
      primitive: 'integer',
      control: 'slider',
      labelKey: 'l.value',
      minimum: 0,
      maximum: 10,
      step: 1,
    },
    initial: 0,
    interact: (container) =>
      fireEvent.change(scoped(container, '[data-binding="f_value"] input[type="range"]'), {
        target: { value: '5' },
      }),
  },
  {
    label: 'time',
    field: { fieldId: 'f_value', primitive: 'time', control: 'time', labelKey: 'l.value' },
    initial: '09:30',
    interact: (container) =>
      fireEvent.keyDown(scoped(container, '[data-binding="f_value"] [data-segment="minutes"]'), {
        key: 'ArrowUp',
      }),
  },
  {
    label: 'quantity unit',
    field: {
      fieldId: 'f_value',
      primitive: 'quantity',
      control: 'quantity',
      labelKey: 'l.value',
      units: ['sqm', 'lm'],
      scale: 0,
    },
    initial: { value: '5', unit: 'sqm' },
    interact: (container) =>
      fireEvent.change(scoped(container, 'select.ax-control--quantity-unit'), {
        target: { value: 'lm' },
      }),
  },
  {
    label: 'combobox',
    field: {
      fieldId: 'f_value',
      primitive: 'string',
      control: 'combobox',
      labelKey: 'l.value',
      options: [
        { code: 'a', labelKey: 'l.value' },
        { code: 'b', labelKey: 'l.value' },
      ],
    },
    initial: 'a',
    prepare: (container) =>
      fireEvent.focus(scoped(container, '[data-binding="f_value"] input[role="combobox"]')),
    interact: (container) => {
      const option = container.querySelectorAll<HTMLElement>(
        '[data-binding="f_value"] [role="option"]',
      )[1];
      if (option === undefined) throw new Error('the combobox painted no second option');
      fireEvent.mouseDown(option);
    },
  },
  {
    label: 'address',
    field: { fieldId: 'f_value', primitive: 'address', control: 'address', labelKey: 'l.value' },
    initial: { line1: '1 A St', city: 'Town', postalCode: '2000', country: 'AU' },
    interact: (container) =>
      fireEvent.change(scoped(container, '[data-binding="f_value"] input.ax-control--address'), {
        target: { value: '2 B St' },
      }),
  },
  {
    label: 'coordinate',
    field: { fieldId: 'f_value', primitive: 'coordinate', control: 'map', labelKey: 'l.value' },
    initial: { latitude: '1.5', longitude: '2.5' },
    interact: (container) =>
      fireEvent.change(scoped(container, '[data-binding="f_value"] input.ax-control--coordinate'), {
        target: { value: '1.6' },
      }),
  },
  {
    label: 'barcode',
    field: { fieldId: 'f_value', primitive: 'string', control: 'barcode', labelKey: 'l.value' },
    initial: '',
    interact: (container) =>
      fireEvent.change(scoped(container, '[data-binding="f_value"] input'), {
        target: { value: 'TR-1' },
      }),
  },
  {
    label: 'multiselect',
    field: {
      fieldId: 'f_value',
      primitive: 'array',
      control: 'multiselect',
      labelKey: 'l.value',
      rowKey: { mode: 'assigned' },
      items: { primitive: 'string' },
      options: [
        { code: 'a', labelKey: 'l.value' },
        { code: 'b', labelKey: 'l.value' },
      ],
    },
    initial: ['a'],
    interact: (container) => {
      const boxes = container.querySelectorAll<HTMLInputElement>(
        '[data-binding="f_value"] input[type="checkbox"]',
      );
      const second = boxes[1];
      if (second === undefined) throw new Error('the group painted no second checkbox');
      fireEvent.click(second);
    },
  },
];

function selectedNode(compiled: CompiledSchema, fieldId: string): RenderControlNode {
  const node = renderLayout({
    layout: [{ kind: 'field', nodeId: 'selected', fieldId, colSpan: 1, visible: true }],
    fields: compiled.fields,
    translate: (key) => key,
  })[0];
  if (node?.kind !== 'field') throw new Error('the selected field did not render');
  return node;
}

describe('every control family that can be refused', () => {
  it.each(REFUSAL_CASES)('$label reports one refusal and keeps the record', (testCase) => {
    const { container, handle } = mount(testCase.field, testCase.initial);
    testCase.prepare?.(container);
    revokeThen(handle, () => {
      expect(() => testCase.interact(container)).not.toThrow();
    });
    expect(stored(container)).toEqual(testCase.initial);
    expectPaintedRefusal(container);
    const field = scoped(container, '[data-binding="f_value"]');
    expect(field.hasAttribute('data-invalid')).toBe(true);
  });

  it('does not revive a refusal after the control leaves and returns to its binding', () => {
    const other = { ...INTEGER, fieldId: 'f_other' };
    const compiled = schemaOf([INTEGER, other]);
    const handle: HandleRef = { current: undefined };
    const surface = (fieldId: string): ReactElement => (
      <FormProvider
        compiled={compiled}
        initialValues={{ f_value: 0, f_other: 0 }}
        idPrefix="refusal"
        idFactory={seededIdFactory('refusal')}
      >
        <Control node={selectedNode(compiled, fieldId)} translate={(key) => key} />
        <FieldValueReader />
        <Capture targetRef={handle} />
      </FormProvider>
    );
    const view = render(surface('f_value'));
    revokeThen(handle, () => {
      fireEvent.change(entry(view.container), { target: { value: '42' } });
    });
    expect(refusal(view.container)).toBeDefined();

    view.rerender(surface('f_other'));
    expect(view.container.querySelector('[data-write="refused"]')).toBeNull();
    view.rerender(surface('f_value'));
    expect(view.container.querySelector('[data-write="refused"]')).toBeNull();
  });

  it.each([
    {
      fieldId: 'f_value',
      primitive: 'date',
      control: 'date',
      labelKey: 'l.value',
    },
    {
      fieldId: 'f_value',
      primitive: 'instant',
      control: 'datetime',
      labelKey: 'l.value',
    },
  ] as const)('associates a refused $control write with its date input', (field) => {
    const initial = field.primitive === 'date' ? '2026-09-01' : '2026-09-01T09:30:00.000Z';
    const { container, handle } = mount(field, initial);
    const input = entry(container);
    fireEvent.focus(input);
    revokeThen(handle, () => {
      fireEvent.change(input, { target: { value: '2026-09-02' } });
      fireEvent.blur(input);
    });

    expect(stored(container)).toBe(initial);
    expect(refusal(container).textContent).toContain(formCopy('en').writeRefused());
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const ids = (input.getAttribute('aria-describedby') ?? '').split(' ').filter((id) => id !== '');
    expect(ids).toContain(refusal(container).id);
    for (const id of ids) expect(container.querySelector(`[id="${id}"]`)).not.toBeNull();
  });
});

/** A repeating record named by a cell, with one buffered amount per row to answer. */
function roomAmounts(): CompiledSchema {
  return {
    schemaId: 'refusal_row_rename',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_rooms',
        primitive: 'array',
        labelKey: 'l.value',
        rowKey: { mode: 'natural', fieldId: 'f_room_code' },
        fields: [
          { fieldId: 'f_room_code', primitive: 'string', control: 'text', labelKey: 'l.value' },
          { fieldId: 'f_amount', primitive: 'integer', control: 'integer', labelKey: 'l.value' },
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
    messages: MESSAGES,
  };
}

/**
 * A refusal belongs to the control the reader is in, not to the row's committed address.
 *
 * Renaming the row in place moves the key every sibling binds under. A refusal that went with
 * the old key would either vanish under the reader or follow a binding it never described; the
 * entry it was reported beside stays the control it is, and the next answer clears it.
 */
describe('a refused entry in a row renamed in place', () => {
  it('keeps the refusal beside the same entry and clears it on the next answer', () => {
    const compiled = roomAmounts();
    const handle: HandleRef = { current: undefined };
    const { container } = render(
      <FormProvider
        compiled={compiled}
        initialValues={{ f_rooms: [{ f_room_code: 'row_1', f_amount: 0 }] }}
        idPrefix="refusal-rename"
        idFactory={seededIdFactory('refusal-rename')}
      >
        <RenderedForm fields={compiled.fields} translate={(key) => key} />
        <Capture targetRef={handle} />
      </FormProvider>,
    );
    const row = container.querySelector<HTMLElement>('[data-row="row_1"]');
    if (row === null) throw new Error('the row is not painted');
    const amount = row.querySelector<HTMLInputElement>('[data-binding="f_amount"] input');
    const keyEntry = row.querySelector<HTMLInputElement>('[data-binding="f_room_code"] input');
    if (amount === null || keyEntry === null) throw new Error('the row paints no entry to answer');

    // Access is revoked for the amount alone, between the render that offers it and the answer.
    act(() => {
      if (handle.current === undefined) throw new Error('the session handle was not captured');
      handle.current.setAccess({
        accessVersion: 2,
        defaultAccess: 'read_write',
        rules: [{ kind: 'exact', match: 'f_amount', access: 'read_only' }],
      });
      fireEvent.change(amount, { target: { value: '42' } });
    });
    expectPaintedRefusal(container);
    expect(amount.value).toBe('0');

    // The reader renames the row. The entry the refusal is beside is the same element, addressed
    // by a new key, and the refusal still describes it.
    act(() => {
      handle.current?.setAccess(READ_WRITE);
    });
    fireEvent.change(keyEntry, { target: { value: 'row_1a' } });
    expect(container.querySelector('[data-row="row_1a"]')).toBe(row);
    expect(row.querySelector('[data-binding="f_amount"] input')).toBe(amount);
    expectPaintedRefusal(container);
    expect((amount.getAttribute('aria-describedby') ?? '').split(' ')).toContain(
      refusal(container).id,
    );

    // Answering it clears it: one accepted write, no refusal left, and the row keeps its new key.
    fireEvent.change(amount, { target: { value: '43' } });
    expect(container.querySelector('[data-write="refused"]')).toBeNull();
    expect(amount.getAttribute('aria-invalid')).toBe('false');
    expect(handle.current?.getValues()).toEqual({
      f_rooms: [{ f_room_code: 'row_1a', f_amount: 43 }],
    });
  });
});
