// @vitest-environment jsdom
import { FormProvider, seededIdFactory, useField, useFormHandle } from '@azx-pbc/axiom-react';
import type { FormHandle } from '@azx-pbc/axiom-react';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import type {
  CompiledField,
  CompiledMessage,
  CompiledRule,
  CompiledSchema,
  ExprNode,
  WireValue,
} from '@azx-pbc/axiom-runtime';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLayoutEffect } from 'react';
import type { ReactElement } from 'react';
import {
  FormCopyContext,
  HostActionsContext,
  RenderedForm,
  ALPHA2_COUNTRY_CODES,
  formCopy,
} from '@azx-pbc/axiom-web';
import type { HostActions, HostPositionResult, PositionCaptureRequest } from '@azx-pbc/axiom-web';
import { message } from './compiled-message.js';

/**
 * The two structured controls the reference host now paints.
 *
 * Every assertion reads the record through `useField`, or a real DOM relation (a name, a role, a
 * focus target), never the markup agreeing with itself: the findings were wrong writes, partial
 * values replacing complete ones, and a denial that looked like a button doing nothing.
 *
 * A host supplies the position through `HostActions.capturePosition`; no case reaches
 * `navigator.geolocation`, so the suite is deterministic and a machine without a location
 * service runs it unchanged.
 */

afterEach(cleanup);

const TRUE_PRIMARY: ExprNode = { kind: 'literal', domain: 'boolean', value: true };

const LABELS: Readonly<Record<string, string>> = {
  'l.section': 'Record',
  'l.address': 'Home address',
  'l.location': 'Location',
  'l.locked': 'Locked',
};

const MESSAGES: Readonly<Record<string, Readonly<Record<string, CompiledMessage>>>> = {
  'l.section': { en: message('Record') },
  'l.address': { en: message('Home address') },
  'l.location': { en: message('Location') },
  'l.locked': { en: message('Locked') },
};

const ADDRESS: CompiledField = {
  fieldId: 'f_address',
  primitive: 'address',
  control: 'address',
  labelKey: 'l.address',
};

const COORDINATE: CompiledField = {
  fieldId: 'f_location',
  primitive: 'coordinate',
  control: 'map',
  labelKey: 'l.location',
};

const STORED_ADDRESS: WireValue = {
  line1: '1 Test Street',
  city: 'Sydney',
  postalCode: '2000',
  country: 'AU',
};

/** The field-level requirement the browser's required marker and `aria-required` answer to. */
const REQUIRED: CompiledRule = {
  ruleId: 'r_required',
  kind: 'required',
  scope: 'field',
  fieldId: 'f_address',
  evaluateOn: 'client',
  expr: TRUE_PRIMARY,
};

const REQUIRED_LOCATION: CompiledRule = {
  ...REQUIRED,
  ruleId: 'r_required_location',
  fieldId: 'f_location',
};

function FieldValueReader({ fieldId }: { readonly fieldId: string }): ReactElement {
  const field = useField(fieldId);
  return <output data-testid="value">{canonicalizeRestricted(field.value ?? null)}</output>;
}

interface MountOptions {
  readonly field: CompiledField;
  readonly initial?: WireValue;
  readonly actions?: HostActions;
  readonly rules?: readonly CompiledRule[];
  readonly showErrors?: 'always';
  readonly access?: 'read_write' | 'read_only';
  /** The page's language, which the captured-accuracy sentence and the value display read. */
  readonly locale?: string;
  /** Sibling fields a rule reads, opened read/write beside the field under test. */
  readonly companions?: readonly CompiledField[];
  readonly companionValues?: Readonly<Record<string, WireValue>>;
  readonly handle?: { current: FormHandle | undefined };
}

function mount({
  field,
  initial = null,
  actions = {},
  rules = [],
  showErrors,
  access = 'read_write',
  locale = 'en',
  companions = [],
  companionValues = {},
  handle,
}: MountOptions): HTMLElement {
  const fields = [field, ...companions];
  const compiled: CompiledSchema = {
    schemaId: `address_coordinate_${field.fieldId}`,
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    ...(rules.length === 0 ? {} : { rules }),
    layout: [
      {
        kind: 'section',
        titleKey: 'l.section',
        columns: 1,
        children: fields.map((entry) => ({
          kind: 'field' as const,
          fieldId: entry.fieldId,
          colSpan: 1,
        })),
      },
    ],
    messages: MESSAGES,
  };
  const { container } = render(
    <HostActionsContext.Provider value={actions}>
      <FormProvider
        compiled={compiled}
        initialValues={{ [field.fieldId]: initial, ...companionValues }}
        access={[
          { fieldId: field.fieldId, access },
          ...companions.map((entry) => ({ fieldId: entry.fieldId, access: 'read_write' as const })),
        ]}
        idPrefix="structured"
        idFactory={seededIdFactory('structured')}
        {...(showErrors === undefined ? {} : { showErrors })}
      >
        <FormCopyContext.Provider value={formCopy(locale)}>
          <RenderedForm
            fields={compiled.fields}
            translate={(key) => LABELS[key] ?? key}
            locale={locale}
          />
        </FormCopyContext.Provider>
        <FieldValueReader fieldId={field.fieldId} />
        {handle === undefined ? null : <CaptureHandle targetRef={handle} />}
      </FormProvider>
    </HostActionsContext.Provider>,
  );
  return container;
}

function CaptureHandle({
  targetRef,
}: {
  readonly targetRef: { current: FormHandle | undefined };
}): null {
  const handle = useFormHandle();
  useLayoutEffect(() => {
    targetRef.current = handle;
  }, [handle, targetRef]);
  return null;
}

function stored(container: HTMLElement): WireValue {
  const output = container.querySelector('[data-testid="value"]');
  if (output === null) throw new Error('no value output');
  return JSON.parse(output.textContent ?? 'null') as WireValue;
}

function labelled(name: RegExp): HTMLInputElement | HTMLSelectElement {
  return screen.getByLabelText(name) as HTMLInputElement | HTMLSelectElement;
}

function change(element: Element, value: string): void {
  fireEvent.change(element, { target: { value } });
}

/**
 * Types the members these cases share: `line1`, `city` and a postal code. The country select
 * stays with the case because each one chooses a different code, and `line2`/`region` stay empty
 * so the optional members are omitted unless a case types them.
 */
function typeSharedAddressMembers(): void {
  change(labelled(/Line 1.*Home address/), '1 Test Street');
  change(labelled(/City.*Home address/), 'Sydney');
  change(labelled(/Postal code.*Home address/), '2000');
}

describe('an address editor', () => {
  it('keeps a partial value local and never clobbers a stored address', () => {
    const container = mount({ field: ADDRESS, initial: STORED_ADDRESS });
    // A required member emptied makes the draft incomplete: the wire must keep the stored value
    // rather than accept a record whose city is the empty string.
    change(labelled(/City.*Home address/), '');
    expect(stored(container)).toBeNull();
    expect(labelled(/City.*Home address/)).toHaveProperty('value', '');
  });

  it('writes nothing from a fresh field until every required member is present', () => {
    const container = mount({ field: ADDRESS });
    change(labelled(/Line 1.*Home address/), '1 Test Street');
    expect(stored(container)).toBeNull();
    change(labelled(/City.*Home address/), 'Sydney');
    expect(stored(container)).toBeNull();
  });

  it('writes exactly the declared shape when the address is complete', () => {
    const container = mount({ field: ADDRESS });
    typeSharedAddressMembers();
    change(labelled(/Country.*Home address/), 'AU');
    expect(stored(container)).toEqual({
      line1: '1 Test Street',
      city: 'Sydney',
      postalCode: '2000',
      country: 'AU',
    });
  });

  it('omits optional members until they hold text, then carries them', () => {
    const container = mount({ field: ADDRESS });
    typeSharedAddressMembers();
    change(labelled(/Country.*Home address/), 'AU');
    expect(stored(container)).toEqual({
      line1: '1 Test Street',
      city: 'Sydney',
      postalCode: '2000',
      country: 'AU',
    });
    change(labelled(/Line 2.*Home address/), 'Unit 4');
    change(labelled(/Region.*Home address/), 'NSW');
    expect(stored(container)).toEqual({
      line1: '1 Test Street',
      line2: 'Unit 4',
      city: 'Sydney',
      region: 'NSW',
      postalCode: '2000',
      country: 'AU',
    });
  });

  it('writes the upper-case alpha-2 code a country choice names', () => {
    const container = mount({ field: ADDRESS });
    typeSharedAddressMembers();
    const country = labelled(/Country.*Home address/) as HTMLSelectElement;
    // The values are codes, not display names: the label is the catalogue's localised name.
    const option = [...country.options].find((entry) => entry.value === 'NZ');
    expect(option?.textContent).toBe('New Zealand');
    change(country, 'NZ');
    const value = stored(container);
    expect(value !== null && typeof value === 'object' && !Array.isArray(value)).toBe(true);
    expect((value as Readonly<Record<string, WireValue>>)['country']).toBe('NZ');
  });

  it.each([
    { kind: 'blank', postalCode: '' },
    { kind: 'whitespace-only', postalCode: '   ' },
  ])('commits an address with a $kind postal code', ({ postalCode }) => {
    const container = mount({ field: ADDRESS });
    change(labelled(/Line 1.*Home address/), '1 Test Street');
    change(labelled(/City.*Home address/), 'Sydney');
    change(labelled(/Postal code.*Home address/), postalCode);
    change(labelled(/Country.*Home address/), 'AU');
    const value = stored(container);
    // Blank optional text states no member, never an empty string the wire would refuse.
    expect(value).toEqual({ line1: '1 Test Street', city: 'Sydney', country: 'AU' });
    expect(value !== null && typeof value === 'object' && 'postalCode' in value).toBe(false);
  });

  it('commits the postal code trimmed of surrounding whitespace', () => {
    const container = mount({ field: ADDRESS });
    typeSharedAddressMembers();
    change(labelled(/Postal code.*Home address/), '  2000  ');
    change(labelled(/Country.*Home address/), 'AU');
    expect(stored(container)).toEqual({
      line1: '1 Test Street',
      city: 'Sydney',
      postalCode: '2000',
      country: 'AU',
    });
  });

  it('describes every member by the field failure and its own name', () => {
    const container = mount({ field: ADDRESS, rules: [REQUIRED], showErrors: 'always' });
    const line1 = labelled(/Line 1.*Home address/);
    expect(line1.getAttribute('aria-invalid')).toBe('true');
    const describedBy = (line1.getAttribute('aria-describedby') ?? '').split(' ');
    const failure = container.querySelector('[data-binding="f_address"] .ax-error');
    if (failure === null) throw new Error('the address field painted no failure');
    const group = failure.parentElement;
    if (group === null) throw new Error('the failure has no group');
    expect(describedBy).toContain(group.id);
    expect(container.querySelector(`[id="${group.id}"]`)).not.toBeNull();
    // The member's own name includes the field label, so six "City" boxes in one form are six
    // different questions rather than one question asked six times.
    expect(line1.closest('fieldset')?.querySelector('legend')?.textContent).toContain(
      'Home address',
    );
  });
});

describe('a coordinate editor', () => {
  it('starts one position request when the trigger is pressed twice before the pending flush', async () => {
    const pending = Promise.withResolvers<HostPositionResult>();
    const capturePosition = vi.fn(
      (_fieldId: string, _request?: PositionCaptureRequest): Promise<HostPositionResult> =>
        pending.promise,
    );
    mount({ field: COORDINATE, actions: { capturePosition } });
    const trigger = screen.getByRole('button', { name: /Use my location/ });

    // A reader can double-press the trigger in one tick. Both presses reach the handler before
    // React paints the disabled button, so the control's own in-flight guard is the only thing
    // that can refuse the second permission prompt.
    act(() => {
      fireEvent.click(trigger);
      fireEvent.click(trigger);
    });

    expect(capturePosition).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Requesting your location…')).toBeDefined();

    pending.resolve({ outcome: 'denied' });
    await screen.findByText(/Location permission was denied/);
  });

  it('states a denial in words and leaves the manual entries working', async () => {
    const container = mount({
      field: COORDINATE,
      actions: { capturePosition: async () => ({ outcome: 'denied' }) },
    });
    fireEvent.click(screen.getByRole('button', { name: /Use my location/ }));
    const reason = await screen.findByText(/Location permission was denied/);
    expect(reason.textContent).toContain('Enter the coordinates below');
    // The manual path is not a fallback that appears later: it was already on the page and
    // still writes after the denial.
    change(labelled(/Latitude.*Location/), '-33.8688');
    change(labelled(/Longitude.*Location/), '151.2093');
    expect(stored(container)).toEqual({ latitude: '-33.8688', longitude: '151.2093' });
  });

  it('states a request in flight and a timeout in words', async () => {
    const pending = Promise.withResolvers<HostPositionResult>();
    mount({
      field: COORDINATE,
      actions: { capturePosition: () => pending.promise },
    });
    fireEvent.click(screen.getByRole('button', { name: /Use my location/ }));
    expect(screen.getByText('Requesting your location…')).toBeDefined();
    const button = screen.getByRole('button', { name: /Use my location/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    pending.resolve({ outcome: 'timed-out' });
    await screen.findByText(/location request timed out/);
    expect(button.disabled).toBe(false);
    expect(labelled(/Latitude.*Location/)).toBeDefined();
  });

  it('states an unavailable device in words and keeps the manual entries', async () => {
    mount({
      field: COORDINATE,
      actions: { capturePosition: async () => ({ outcome: 'unavailable' }) },
    });
    fireEvent.click(screen.getByRole('button', { name: /Use my location/ }));
    const reason = await screen.findByText(/cannot provide a location/);
    expect(reason.textContent).toContain('coordinates below');
    expect(labelled(/Latitude.*Location/)).toBeDefined();
  });

  it('offers the manual path alone when the host has no capture port', () => {
    mount({ field: COORDINATE });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Enter the coordinates below.')).toBeDefined();
    // The manual entries are the whole control, not a fallback behind a missing capability.
    expect(labelled(/Latitude.*Location/)).toBeDefined();
    expect(labelled(/Longitude.*Location/)).toBeDefined();
  });

  it('forwards label without rowKey at top level and forwards rowKey inside repeating rows', async () => {
    const capturePosition = vi.fn(
      async (_fieldId: string, _request?: PositionCaptureRequest): Promise<HostPositionResult> => ({
        outcome: 'granted',
        latitude: -33.8688,
        longitude: 151.2093,
        capturedAt: '2026-09-02T11:00:00.000Z',
      }),
    );
    mount({ field: COORDINATE, actions: { capturePosition } });
    fireEvent.click(screen.getByRole('button', { name: /Use my location/ }));
    await waitFor(() => {
      expect(capturePosition).toHaveBeenCalledWith('f_location', {
        label: 'Location',
        signal: expect.any(AbortSignal),
      });
    });
    cleanup();
    capturePosition.mockClear();

    const repeated: CompiledSchema = {
      schemaId: 'coordinate_row_key',
      schemaVersion: 1,
      exprVersion: 1,
      fields: [
        {
          fieldId: 'f_stops',
          primitive: 'array',
          rowKey: { mode: 'natural', fieldId: 'f_stop_id' },
          labelKey: 'l.stops',
          fields: [
            { fieldId: 'f_stop_id', primitive: 'string', control: 'text', labelKey: 'l.stop' },
            COORDINATE,
          ],
        },
      ],
      layout: [
        {
          kind: 'section',
          titleKey: 'l.section',
          columns: 1,
          children: [{ kind: 'field', fieldId: 'f_stops', colSpan: 1 }],
        },
      ],
      messages: MESSAGES,
    };
    render(
      <HostActionsContext.Provider value={{ capturePosition }}>
        <FormProvider
          compiled={repeated}
          initialValues={{
            f_stops: [
              { f_stop_id: 'stop-north', f_location: null },
              { f_stop_id: 'stop-south', f_location: null },
            ],
          }}
          access={[
            { fieldId: 'f_stops', access: 'read_write' },
            { fieldId: 'f_stop_id', access: 'read_write' },
            { fieldId: 'f_location', access: 'read_write' },
          ]}
          idPrefix="coord-rows"
          idFactory={seededIdFactory('coord-rows')}
        >
          <RenderedForm fields={repeated.fields} translate={(key) => LABELS[key] ?? key} />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    const buttons = screen.getAllByRole('button', { name: /Use my location/ });
    expect(buttons).toHaveLength(2);
    const secondButton = buttons[1];
    if (secondButton === undefined) throw new Error('expected two position capture buttons');
    fireEvent.click(secondButton);
    await waitFor(() => {
      expect(capturePosition).toHaveBeenCalledWith('f_location', {
        label: 'Location',
        rowKey: 'stop-south',
        signal: expect.any(AbortSignal),
      });
    });
  });

  it('refuses an out-of-range latitude inline and writes nothing', () => {
    const container = mount({ field: COORDINATE });
    const latitude = labelled(/Latitude.*Location/);
    change(latitude, '91');
    change(labelled(/Longitude.*Location/), '151.2093');
    const refusal = screen.getByRole('alert');
    expect(refusal.textContent).toBe('Enter a latitude between -90 and 90.');
    expect(latitude.getAttribute('aria-invalid')).toBe('true');
    expect((latitude.getAttribute('aria-describedby') ?? '').split(' ')).toContain(refusal.id);
    expect(stored(container)).toBeNull();
  });

  it('refuses a longitude below the range as well', () => {
    const container = mount({ field: COORDINATE });
    change(labelled(/Latitude.*Location/), '10');
    change(labelled(/Longitude.*Location/), '-180.0001');
    expect(screen.getByRole('alert').textContent).toBe('Enter a longitude between -180 and 180.');
    expect(stored(container)).toBeNull();
  });

  it('writes a captured position as canonical text with its accuracy', async () => {
    const container = mount({
      field: COORDINATE,
      actions: {
        capturePosition: async () => ({
          outcome: 'granted',
          latitude: -33.8688,
          longitude: 151.2093,
          accuracy: 12,
          capturedAt: '2026-09-01T09:00:00.000Z',
        }),
      },
    });
    fireEvent.click(screen.getByRole('button', { name: /Use my location/ }));
    await waitFor(() => {
      expect(stored(container)).toEqual({
        latitude: '-33.8688',
        longitude: '151.2093',
        accuracy: '12',
      });
    });
    expect((labelled(/Latitude.*Location/) as HTMLInputElement).value).toBe('-33.8688');
    expect((labelled(/Longitude.*Location/) as HTMLInputElement).value).toBe('151.2093');
    expect(screen.getByText('12 m')).toBeDefined();
    expect(screen.getByText('01/09/2026 09:00 UTC')).toBeDefined();
  });

  it('discards a position fix that settles after the reader typed the point', async () => {
    const pending = Promise.withResolvers<HostPositionResult>();
    const container = mount({
      field: COORDINATE,
      actions: { capturePosition: () => pending.promise },
    });
    const button = screen.getByRole('button', { name: /Use my location/ });
    fireEvent.click(button);
    expect(button).toHaveProperty('disabled', true);

    change(labelled(/Latitude.*Location/), '10');
    change(labelled(/Longitude.*Location/), '20');
    expect(stored(container)).toEqual({ latitude: '10', longitude: '20' });
    // The request is still outstanding, so the control keeps saying so and offers no second one.
    expect(button).toHaveProperty('disabled', true);
    expect(screen.getByText('Requesting your location…')).toBeDefined();

    pending.resolve({
      outcome: 'granted',
      latitude: -33.8688,
      longitude: 151.2093,
      accuracy: 12,
      capturedAt: '2026-09-01T09:00:00.000Z',
    });
    await waitFor(() => expect(button).toHaveProperty('disabled', false));
    // The typed point is the answer now: the fix that arrived late may not replace it, and the
    // control announces no capture over it.
    expect(stored(container)).toEqual({ latitude: '10', longitude: '20' });
    expect(labelled(/Latitude.*Location/)).toHaveProperty('value', '10');
    expect(labelled(/Longitude.*Location/)).toHaveProperty('value', '20');
    expect(screen.queryByText('Requesting your location…')).toBeNull();
    expect(screen.queryByText('12 m')).toBeNull();
  });

  it('discards a failed request that settles after the reader typed the point', async () => {
    const pending = Promise.withResolvers<HostPositionResult>();
    const container = mount({
      field: COORDINATE,
      actions: { capturePosition: () => pending.promise },
    });
    const button = screen.getByRole('button', { name: /Use my location/ });
    fireEvent.click(button);
    change(labelled(/Latitude.*Location/), '10');
    change(labelled(/Longitude.*Location/), '20');

    pending.reject(new Error('a stale location failure'));
    await waitFor(() => expect(button).toHaveProperty('disabled', false));

    expect(stored(container)).toEqual({ latitude: '10', longitude: '20' });
    expect(labelled(/Latitude.*Location/)).toHaveProperty('value', '10');
    expect(labelled(/Longitude.*Location/)).toHaveProperty('value', '20');
    expect(screen.queryByText('a stale location failure')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('discards a position fix that arrives after the field leaves the page', async () => {
    const pending = Promise.withResolvers<HostPositionResult>();
    const container = mount({
      field: COORDINATE,
      actions: { capturePosition: () => pending.promise },
      companions: [
        { fieldId: 'f_locked', primitive: 'boolean', control: 'checkbox', labelKey: 'l.locked' },
      ],
      companionValues: { f_locked: false },
      rules: [
        {
          ruleId: 'r_location_visible',
          kind: 'visible',
          scope: 'field',
          fieldId: 'f_location',
          evaluateOn: 'client',
          expr: {
            kind: 'compare',
            op: '==',
            args: [
              { kind: 'path', path: 'f_locked' },
              { kind: 'literal', domain: 'boolean', value: false },
            ],
          },
        },
      ],
    });
    fireEvent.click(screen.getByRole('button', { name: /Use my location/ }));
    fireEvent.click(screen.getByLabelText(/Locked/));
    expect(screen.queryByRole('button', { name: /Use my location/ })).toBeNull();

    await act(async () => {
      pending.resolve({
        outcome: 'granted',
        latitude: -33.8688,
        longitude: 151.2093,
        capturedAt: '2026-09-01T09:00:00.000Z',
      });
      await pending.promise;
    });

    expect(stored(container)).toBeNull();
  });

  it('discards a position fix that arrives after the record resets', async () => {
    const pending = Promise.withResolvers<HostPositionResult>();
    const handle: { current: FormHandle | undefined } = { current: undefined };
    const container = mount({
      field: COORDINATE,
      actions: { capturePosition: () => pending.promise },
      handle,
    });
    fireEvent.click(screen.getByRole('button', { name: /Use my location/ }));
    act(() => {
      handle.current?.reset({ f_location: null });
    });

    await act(async () => {
      pending.resolve({
        outcome: 'granted',
        latitude: -33.8688,
        longitude: 151.2093,
        capturedAt: '2026-09-01T09:00:00.000Z',
      });
      await pending.promise;
    });

    expect(stored(container)).toBeNull();
  });

  it('drops a captured accuracy when the point is edited by hand', async () => {
    const container = mount({
      field: COORDINATE,
      actions: {
        capturePosition: async () => ({
          outcome: 'granted',
          latitude: -33.8688,
          longitude: 151.2093,
          accuracy: 12,
          capturedAt: '2026-09-01T09:00:00.000Z',
        }),
      },
    });
    fireEvent.click(screen.getByRole('button', { name: /Use my location/ }));
    await waitFor(() => expect(stored(container)).not.toBeNull());
    change(labelled(/Latitude.*Location/), '-33.87');
    expect(stored(container)).toEqual({ latitude: '-33.87', longitude: '151.2093' });
  });

  it('does not report a capture the record refused while the request was in flight', async () => {
    const pending = Promise.withResolvers<HostPositionResult>();
    const container = mount({
      field: COORDINATE,
      actions: { capturePosition: () => pending.promise },
      // The field is enabled only while `f_locked` is false, so a rule can close it under the
      // longest wait a control makes of a reader: the permission prompt.
      companions: [
        { fieldId: 'f_locked', primitive: 'boolean', control: 'checkbox', labelKey: 'l.locked' },
      ],
      companionValues: { f_locked: false },
      rules: [
        {
          ruleId: 'r_location_enabled',
          kind: 'enabled',
          scope: 'field',
          fieldId: 'f_location',
          evaluateOn: 'client',
          expr: {
            kind: 'compare',
            op: '==',
            args: [
              { kind: 'path', path: 'f_locked' },
              { kind: 'literal', domain: 'boolean', value: false },
            ],
          },
        },
      ],
    });
    fireEvent.click(screen.getByRole('button', { name: /Use my location/ }));
    // The reader ticks a box while the permission prompt is open, and the rule closes the field.
    fireEvent.click(screen.getByLabelText(/Locked/));
    pending.resolve({
      outcome: 'granted',
      latitude: -37.8136,
      longitude: 144.9631,
      accuracy: 5,
      capturedAt: '2026-09-01T09:00:00.000Z',
    });

    await waitFor(() => {
      const status = container
        .querySelector('[data-position-status]')
        ?.getAttribute('data-position-status');
      if (status === 'requesting') throw new Error('the host answer has not settled yet');
    });
    // The record kept nothing, so the control must not say it captured anything, and the refusal
    // states why with the engine's own reason attached.
    expect(stored(container)).toBeNull();
    expect(
      container.querySelector('[data-position-status]')?.getAttribute('data-position-status'),
    ).not.toBe('granted');
    expect(container.querySelector('[data-write="refused"]')).not.toBeNull();
    expect(container.querySelector('[data-write-detail]')?.textContent ?? '').not.toBe('');
  });

  it('keeps the draft and states why when a manual edit is refused', () => {
    const container = mount({
      field: COORDINATE,
      rules: [
        {
          ruleId: 'r_location_disabled',
          kind: 'enabled',
          scope: 'field',
          fieldId: 'f_location',
          evaluateOn: 'client',
          expr: { kind: 'literal', domain: 'boolean', value: false },
        },
      ],
    });
    change(labelled(/Latitude.*Location/), '-33.8688');
    change(labelled(/Longitude.*Location/), '151.2093');
    fireEvent.blur(labelled(/Longitude.*Location/));

    expect(container.querySelector('[data-write="refused"]')).not.toBeNull();
    expect(container.querySelector('[data-write="refused"]')?.textContent ?? '').not.toBe('');
    // What the reader typed stays where they typed it; a refusal is not an erasure.
    expect(labelled(/Latitude.*Location/)).toHaveProperty('value', '-33.8688');
    expect(labelled(/Longitude.*Location/)).toHaveProperty('value', '151.2093');
    expect(stored(container)).toBeNull();
  });

  it('formats the captured accuracy in the host locale', async () => {
    const container = mount({
      field: COORDINATE,
      locale: 'de',
      actions: {
        capturePosition: async () => ({
          outcome: 'granted',
          latitude: 52.52,
          longitude: 13.405,
          accuracy: 12.5,
          capturedAt: '2026-03-04T09:30:00.000Z',
        }),
      },
    });
    // The summary is the value display's sentence, so it takes the marks of the form's locale.
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() => {
      expect(container.querySelector('.ax-position-summary')?.textContent).toContain('12,5 m');
    });
    expect(container.querySelector('.ax-position-summary')?.textContent).not.toContain('12.5 m');
  });
});

describe('a read-only binding', () => {
  it('paints the address as a value and offers no member to edit', () => {
    const container = mount({
      field: ADDRESS,
      initial: STORED_ADDRESS,
      access: 'read_only',
    });
    const output = container.querySelector('[data-binding="f_address"] output');
    expect(output).not.toBeNull();
    expect(output?.textContent).toContain('1 Test Street');
    expect(output?.textContent).toContain('Sydney');
    expect(output?.textContent).toContain('Australia');
    expect(container.querySelector('[data-binding="f_address"] input')).toBeNull();
    expect(container.querySelector('[data-binding="f_address"] select')).toBeNull();
  });

  it('paints the coordinate as a value and offers no capture button', () => {
    const container = mount({
      field: COORDINATE,
      initial: { latitude: '-33.8688', longitude: '151.2093', accuracy: '12' },
      access: 'read_only',
      actions: { capturePosition: async () => ({ outcome: 'denied' }) },
    });
    const output = container.querySelector('[data-binding="f_location"] output');
    expect(output?.textContent).toContain('-33.8688, 151.2093 ±12 m');
    expect(container.querySelector('[data-binding="f_location"] input')).toBeNull();
    expect(container.querySelector('[data-binding="f_location"] button')).toBeNull();
  });
});

describe('the 44 px target contract', () => {
  it('uses the sheet’s control and button classes', () => {
    mount({ field: ADDRESS });
    expect(labelled(/Line 1.*Home address/).className).toContain('ax-control');
    expect(labelled(/Country.*Home address/).className).toContain('ax-control');
    cleanup();
    mount({
      field: COORDINATE,
      actions: { capturePosition: async () => ({ outcome: 'unavailable' }) },
    });
    expect(labelled(/Latitude.*Location/).className).toContain('ax-control');
    expect(screen.getByRole('button', { name: /Use my location/ }).className).toContain(
      'ax-button',
    );
  });
});

describe('the two controls are keyboard-operable and labelled', () => {
  it('gives the address one named group and six named stops', () => {
    mount({ field: ADDRESS, rules: [REQUIRED] });
    expect(screen.getByRole('group', { name: /Home address/ })).toBeDefined();
    const members: readonly (readonly [RegExp, string])[] = [
      [/Line 1.*Home address/, 'true'],
      [/Line 2.*Home address/, 'false'],
      [/City.*Home address/, 'true'],
      [/Region.*Home address/, 'false'],
      [/Postal code.*Home address/, 'false'],
      [/Country.*Home address/, 'true'],
    ];
    for (const [name, required] of members) {
      const element = labelled(name);
      element.focus();
      expect(document.activeElement).toBe(element);
      expect(element.getAttribute('aria-required')).toBe(required);
    }
  });

  it('gives the coordinate one named group, two named stops and a real button', () => {
    mount({
      field: COORDINATE,
      rules: [REQUIRED_LOCATION],
      actions: { capturePosition: async () => ({ outcome: 'unavailable' }) },
    });
    expect(screen.getByRole('group', { name: /Location/ })).toBeDefined();
    for (const name of [/Latitude.*Location/, /Longitude.*Location/]) {
      const element = labelled(name);
      element.focus();
      expect(document.activeElement).toBe(element);
      expect(element.getAttribute('inputmode')).toBe('decimal');
      expect(element.getAttribute('aria-required')).toBe('true');
    }
    const button = screen.getByRole('button', { name: /Use my location/ });
    expect(button.tagName).toBe('BUTTON');
    button.focus();
    expect(document.activeElement).toBe(button);
  });
});

describe('the exported ISO country list', () => {
  it('is a frozen, sorted, upper-case alpha-2 list the address control offers', () => {
    expect(Object.isFrozen(ALPHA2_COUNTRY_CODES)).toBe(true);
    expect(ALPHA2_COUNTRY_CODES.length).toBeGreaterThan(200);
    expect(new Set(ALPHA2_COUNTRY_CODES).size).toBe(ALPHA2_COUNTRY_CODES.length);
    for (const code of ALPHA2_COUNTRY_CODES) expect(code).toMatch(/^[A-Z]{2}$/u);
    expect([...ALPHA2_COUNTRY_CODES]).toEqual([...ALPHA2_COUNTRY_CODES].sort());
    expect(ALPHA2_COUNTRY_CODES).toEqual(expect.arrayContaining(['US', 'GB', 'JP', 'BR']));
  });

  it('is the exact list the reference address control offers', () => {
    mount({ field: ADDRESS });
    const country = labelled(/Country.*Home address/) as HTMLSelectElement;
    // The placeholder names no country; every other option is one code from the shared list.
    expect([...country.options].slice(1).map((option) => option.value)).toEqual([
      ...ALPHA2_COUNTRY_CODES,
    ]);
  });
});

describe('the catalogue words for the structured controls', () => {
  const LOCALES = ['en', 'es', 'pt', 'ar', 'fr'] as const;

  it('carries every new sentence in every fixture locale', () => {
    for (const locale of LOCALES) {
      const copy = formCopy(locale);
      expect(copy.addressLine1().length).toBeGreaterThan(0);
      expect(copy.addressCity().length).toBeGreaterThan(0);
      expect(copy.addressCountryPlaceholder().length).toBeGreaterThan(0);
      expect(copy.memberScope('Home address')).toContain('Home address');
      expect(copy.coordinateLatitude().length).toBeGreaterThan(0);
      expect(copy.coordinateRange('-90', '90')).toContain('-90');
      expect(
        copy.coordinateOutOfRange(copy.coordinateLatitude(), '-90', '90').length,
      ).toBeGreaterThan(0);
      expect(copy.positionCapture('Home address')).toContain('Home address');
      expect(copy.positionManualHint().length).toBeGreaterThan(0);
      expect(copy.positionDenied().length).toBeGreaterThan(0);
      expect(copy.positionUnavailable().length).toBeGreaterThan(0);
      expect(copy.positionTimedOut().length).toBeGreaterThan(0);
      expect(copy.positionMetres('12')).toContain('12');
      expect(copy.positionCapturedAt('2026-09-01T09:00:00.000Z')).toContain('2026');
      expect(copy.countryName('DE').length).toBeGreaterThan(0);
    }
    // The catalogues own their words rather than falling back to English.
    expect(formCopy('es').addressCity()).not.toBe(formCopy('en').addressCity());
    expect(formCopy('fr').positionDenied()).not.toBe(formCopy('en').positionDenied());
    expect(formCopy('ja').positionDenied()).toBe(formCopy('en').positionDenied());
  });

  it('names countries in the reader’s locale', () => {
    expect(formCopy('en').countryName('DE')).toBe('Germany');
    expect(formCopy('fr').countryName('DE')).toBe('Allemagne');
    expect(formCopy('es').countryName('DE')).not.toBe(formCopy('en').countryName('DE'));
    expect(formCopy('ar').countryName('DE')).not.toBe(formCopy('en').countryName('DE'));
  });
});
