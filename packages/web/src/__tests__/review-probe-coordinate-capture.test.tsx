// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import type {
  CompiledMessage,
  CompiledRule,
  CompiledSchema,
  WireRecord,
} from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory, useField } from '@azx-pbc/axiom-react';
import { HostActionsContext, RenderedForm } from '@azx-pbc/axiom-web';
import type { HostPositionResult } from '@azx-pbc/axiom-web';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';

/**
 * The coordinate control's capture path when the field stops accepting writes while the host's
 * position request is still in flight.
 *
 * A geolocation prompt is the longest wait a form control makes of a reader, and any `enabled`
 * rule may close under it. What the control paints when the promise settles then decides whether
 * the page tells the reader their position was captured when the record kept the old one.
 */

afterEach(cleanup);

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

const MESSAGES: Readonly<Record<string, Readonly<Record<string, CompiledMessage>>>> = {
  'l.place': { en: message('Place') },
  'l.locked': { en: message('Locked') },
};

/** The coordinate is enabled only while `f_locked` is false. */
const ENABLED_RULE: CompiledRule = {
  ruleId: 'r_place_enabled',
  kind: 'enabled',
  scope: 'field',
  fieldId: 'f_place',
  evaluateOn: 'client',
  expr: {
    kind: 'compare',
    op: '==',
    args: [
      { kind: 'path', path: 'f_locked' },
      { kind: 'literal', domain: 'boolean', value: false },
    ],
  },
};

function schema(): CompiledSchema {
  return {
    schemaId: 'review_probe_coordinate',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      { fieldId: 'f_place', primitive: 'coordinate', control: 'map', labelKey: 'l.place' },
      { fieldId: 'f_locked', primitive: 'boolean', control: 'checkbox', labelKey: 'l.locked' },
    ],
    rules: [ENABLED_RULE],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.place',
        columns: 1,
        children: [
          { kind: 'field', fieldId: 'f_place', colSpan: 1 },
          { kind: 'field', fieldId: 'f_locked', colSpan: 1 },
        ],
      },
    ],
    messages: MESSAGES,
    locales: ['en'],
    defaultLocale: 'en',
  };
}

/** The record, read through the binding rather than through the markup. */
function ValueProbe(): ReactElement {
  const field = useField('f_place');
  return <output data-testid="value">{canonicalizeRestricted(field.value ?? null)}</output>;
}

const READING = {
  outcome: 'granted',
  latitude: -37.8136,
  longitude: 144.9631,
  accuracy: 5,
  capturedAt: '2026-09-01T09:00:00.000Z',
} satisfies HostPositionResult & WireRecord;

describe('a coordinate capture that settles after the field stops taking writes', () => {
  it('does not report a capture it did not store', async () => {
    let settle: ((result: HostPositionResult) => void) | undefined;
    const capturePosition = vi.fn(
      () =>
        new Promise<HostPositionResult>((resolve) => {
          settle = resolve;
        }),
    );
    const compiled = schema();
    const { container } = render(
      <HostActionsContext.Provider value={{ capturePosition }}>
        <FormProvider
          compiled={compiled}
          initialValues={{ f_place: null, f_locked: false }}
          access={[
            { fieldId: 'f_place', access: 'read_write' },
            { fieldId: 'f_locked', access: 'read_write' },
          ]}
          showErrors="always"
          idPrefix="coord"
          idFactory={seededIdFactory('coord')}
        >
          <RenderedForm fields={compiled.fields} translate={(key) => key} locale="en" />
          <ValueProbe />
        </FormProvider>
      </HostActionsContext.Provider>,
    );
    const capture = [...container.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      (button.textContent ?? '').includes('Use my location'),
    );
    if (capture === undefined) throw new Error('no capture button');
    fireEvent.click(capture);
    expect(capturePosition).toHaveBeenCalledTimes(1);
    // The reader ticks a box while the permission prompt is open, and the rule closes the field.
    const locked = container.querySelector<HTMLInputElement>('#coord-f_locked');
    if (locked === null) throw new Error('no driver checkbox');
    fireEvent.click(locked);
    const status = (): string =>
      container.querySelector('[data-position-status]')?.getAttribute('data-position-status') ??
      'none';
    settle?.(READING);
    await waitFor(() => {
      if (status() === 'requesting') throw new Error('the host answer has not settled yet');
    });
    const stored: unknown = JSON.parse(
      container.querySelector('[data-testid="value"]')?.textContent ?? 'null',
    );
    expect(stored).toBeNull();
    expect(status(), 'the control does not claim a capture the record refused').not.toBe('granted');
    // The refusal is reported by the field's one refusal region, with the engine's own reason.
    expect(container.querySelector('[data-write="refused"]')).not.toBeNull();
    expect(container.querySelector('[data-write-detail]')?.textContent ?? '').not.toBe('');
  });

  it('paints a refusal alert and keeps the draft when a manual coordinate edit is refused', () => {
    const compiled = schema();
    const { container } = render(
      <FormProvider
        compiled={compiled}
        initialValues={{ f_place: null, f_locked: true }}
        access={[
          { fieldId: 'f_place', access: 'read_write' },
          { fieldId: 'f_locked', access: 'read_write' },
        ]}
        showErrors="always"
        idPrefix="coordrefuse"
        idFactory={seededIdFactory('coordrefuse')}
      >
        <RenderedForm fields={compiled.fields} translate={(key) => key} locale="en" />
        <ValueProbe />
      </FormProvider>,
    );
    const lat = container.querySelector<HTMLInputElement>('#coordrefuse-f_place-latitude');
    const lng = container.querySelector<HTMLInputElement>('#coordrefuse-f_place-longitude');
    if (lat === null || lng === null) throw new Error('missing coordinate inputs');

    fireEvent.change(lat, { target: { value: '-33.8688' } });
    fireEvent.change(lng, { target: { value: '151.2093' } });
    fireEvent.blur(lng);

    expect(container.querySelector('[data-write="refused"]')).not.toBeNull();
    expect(container.querySelector('[data-write="refused"]')?.textContent ?? '').not.toBe('');
    expect(lat.value).toBe('-33.8688');
    expect(lng.value).toBe('151.2093');
    expect(
      JSON.parse(container.querySelector('[data-testid="value"]')?.textContent ?? 'null'),
    ).toBeNull();
  });
});
