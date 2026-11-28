// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import type { CompiledField, CompiledMessage, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory, useField } from '@azx-pbc/axiom-react';
import { canonicalizeRestricted } from '@azx-pbc/axiom-runtime';
import { RenderedForm } from '@azx-pbc/axiom-web';
import type { ControlComponentProps } from '@azx-pbc/axiom-web';
import { mountControl, schemaFor, storedValue } from './control-harness.js';

/**
 * The control renderer's override seam, the integer stepper and the duration entry, probed where
 * the existing suites do not look.
 *
 * `components-slot.test.tsx` proves the slot contract on one control (a `date`), a family whose
 * label the adapter paints. The boolean family paints its label inside the default entry, so the
 * same slot is a different contract there. The rest of the file holds the two entries whose
 * refusal path has no sentence, the media entry's relations, and the re-render measurement at the
 * initiative's 500-field scale.
 */

afterEach(cleanup);

function message(text: string): CompiledMessage {
  return { source: text, nodes: [{ kind: 'content', value: text }], locale: 'en' };
}

const MESSAGES: Readonly<Record<string, Readonly<Record<string, CompiledMessage>>>> = {
  'l.value': { en: message('Value') },
};

/** A flat document of `count` text fields: the initiative's 500-field form, without a compiler. */
function wideSchema(count: number): CompiledSchema {
  const fields: CompiledField[] = Array.from({ length: count }, (_unused, index) => ({
    fieldId: `f_${String(index)}`,
    primitive: 'string',
    control: 'text',
    labelKey: 'l.value',
  }));
  return {
    schemaId: 'review_probe_wide',
    schemaVersion: 1,
    exprVersion: 1,
    fields,
    layout: [
      {
        kind: 'section',
        titleKey: 'l.value',
        columns: 1,
        children: fields.map((field) => ({
          kind: 'field' as const,
          fieldId: field.fieldId,
          colSpan: 1,
        })),
      },
    ],
    messages: MESSAGES,
    locales: ['en'],
    defaultLocale: 'en',
  };
}

/** One call per render of the slot, so one control's repaint is observable. */
const onPaint = vi.fn();

function CountedText(props: ControlComponentProps): ReactElement {
  onPaint();
  return (
    <input
      id={props.controlId}
      type="text"
      value={typeof props.value === 'string' ? props.value : ''}
      onChange={(event) => props.setValue(event.target.value)}
    />
  );
}

describe('a keystroke at the 500-field scale', () => {
  it('repaints one binding rather than the tree', () => {
    const schema = wideSchema(500);
    const { container } = render(
      <FormProvider
        compiled={schema}
        initialValues={Object.fromEntries(schema.fields.map((field) => [field.fieldId, '1']))}
        access={schema.fields.map((field) => ({
          fieldId: field.fieldId,
          access: 'read_write' as const,
        }))}
        idPrefix="wide"
        idFactory={seededIdFactory('wide')}
      >
        <RenderedForm
          fields={schema.fields}
          translate={(key) => key}
          components={{ text: CountedText }}
        />
      </FormProvider>,
    );
    expect(onPaint).toHaveBeenCalledTimes(500);
    onPaint.mockClear();
    const first = container.querySelector<HTMLInputElement>('#wide-f_0');
    if (first === null) throw new Error('no first control');
    fireEvent.change(first, { target: { value: '2' } });
    // The tree is built once from the layout and each control subscribes to its own binding, so
    // one write repaints the control it was typed into and nothing else.
    expect(onPaint).toHaveBeenCalledTimes(1);
  });
});

/** A host slot that paints the input and nothing else, as the adapter guide's recipe describes. */
function HostCheckbox(props: ControlComponentProps): ReactElement {
  return (
    <input
      id={props.controlId}
      type="checkbox"
      checked={props.value === true}
      disabled={props.disabled}
      readOnly={props.readOnly}
      onChange={(event) => props.setValue(event.target.checked)}
    />
  );
}

/** The record, read through the binding, so a silent write is visible. */
function SlotProbe(): ReactElement {
  const field = useField('f_value');
  return <output data-testid="value">{canonicalizeRestricted(field.value ?? null)}</output>;
}

function mountSlot(
  control: Parameters<typeof schemaFor>[0],
  primitive: CompiledField['primitive'],
  components: Parameters<typeof RenderedForm>[0]['components'],
  idPrefix: string,
): HTMLElement {
  const schema = schemaFor(control, { primitive });
  const { container } = render(
    <FormProvider
      compiled={schema}
      initialValues={{ f_value: null }}
      access={[{ fieldId: 'f_value', access: 'read_write' }]}
      showErrors="always"
      idPrefix={idPrefix}
      idFactory={seededIdFactory(idPrefix)}
    >
      <RenderedForm
        fields={schema.fields}
        translate={(key) => key}
        {...(components === undefined ? {} : { components })}
      />
      <SlotProbe />
    </FormProvider>,
  );
  return container;
}

/** The record the session holds, read through the binding rather than through the markup. */
function slotValue(container: HTMLElement): unknown {
  const probe = container.querySelector('[data-testid="value"]');
  if (probe === null) throw new Error('no value probe');
  return JSON.parse(probe.textContent ?? 'null');
}

describe('a control slot replaces the affordance, not the label', () => {
  it('paints the field label above a replaced checkbox', () => {
    const container = mountSlot('checkbox', 'boolean', { checkbox: HostCheckbox }, 'slotbool');
    const input = container.querySelector<HTMLInputElement>('#slotbool-f_value');
    if (input === null) throw new Error('the slot painted no input');
    // The adapter promises the slot "keeps the adapter's label, hint, error and wrapper"
    // (`packages/web/src/index.ts`). The boolean family paints its label inside the default
    // entry, so a slot that replaces the entry must be handed the label another way — or the
    // control ships with no accessible name at all.
    const labels = [...container.querySelectorAll('[data-binding="f_value"] label')];
    expect(
      labels.map((label) => label.textContent),
      'a replaced boolean control keeps the field label',
    ).toEqual(['l.value * required']);
    expect(input.getAttribute('aria-label')).toBeNull();
  });

  it('paints the field label above a replaced date, which is the family the gate proves', () => {
    const container = mountSlot(
      'date',
      'date',
      { date: (props) => <input id={props.controlId} readOnly /> },
      'slotdate',
    );
    const labels = [...container.querySelectorAll('[data-binding="f_value"] label')];
    expect(labels.map((label) => label.textContent)).toEqual(['l.value * required']);
  });
});

describe('a slot on a control whose writes are always refused', () => {
  it('does not return from setValue as though the write had landed', () => {
    let outcome: 'returned' | 'threw' = 'threw';
    function HostSignature(props: ControlComponentProps): ReactElement {
      return (
        <button
          type="button"
          data-may-write={String(props.mayWrite)}
          onClick={() => {
            try {
              // A `signature_ref` is written by the host's ceremony, never by a user write; the
              // binding refuses this and the slot's own `setValue` must not hide that.
              props.setValue({ id: 'sig_probe', status: 'CAPTURED' });
              outcome = 'returned';
            } catch {
              outcome = 'threw';
            }
          }}
        >
          sign
        </button>
      );
    }
    const container = mountSlot(
      'signature_capture',
      'signature_ref',
      { signature_capture: HostSignature },
      'slotsig',
    );
    const button = container.querySelector<HTMLButtonElement>('button');
    if (button === null) throw new Error('the slot painted no control');
    expect(button.getAttribute('data-may-write')).toBe('false');
    fireEvent.click(button);
    // The engine refused it, so the record never moves and the slot is told both before and on write.
    expect(slotValue(container)).toBeNull();
    expect(outcome, 'a refused slot write is reported rather than swallowed').toBe('threw');
  });
});

describe('an integer stepper over a dirty draft', () => {
  it('never offers a press that writes nothing', () => {
    const field: CompiledField = {
      fieldId: 'f_value',
      primitive: 'integer',
      control: 'integer',
      labelKey: 'l.value',
      minimum: 0,
      maximum: 10,
    };
    const schema = schemaFor('integer', { primitive: 'integer' }, { field });
    const { container } = mountControl(
      'integer',
      { primitive: 'integer' },
      { schema, initialValues: { f_value: 5 } },
    );
    const input = container.querySelector<HTMLInputElement>('[data-binding="f_value"] input');
    if (input === null) throw new Error('no entry');
    fireEvent.change(input, { target: { value: '5.' } });
    expect(input.value).toBe('5.');
    const buttons = [
      ...container.querySelectorAll<HTMLButtonElement>(
        '[data-binding="f_value"] .ax-stepper__button',
      ),
    ];
    const increase = buttons[1];
    if (increase === undefined) throw new Error('no increase button');
    fireEvent.click(increase);
    const wrote = storedValue(container) !== 5;
    expect(
      increase.disabled || wrote,
      'an enabled stepper button must write when it is pressed',
    ).toBe(true);
  });
});

describe('a duration entry', () => {
  it('states why an entry the wire cannot hold is discarded', () => {
    const schema = schemaFor('duration', { primitive: 'duration', field: { unit: 'minutes' } });
    const { container } = mountControl(
      'duration',
      { primitive: 'duration', field: { unit: 'minutes' } },
      { schema, initialValues: { f_value: { amount: 15, unit: 'minutes' } } },
    );
    const input = container.querySelector<HTMLInputElement>('[data-binding="f_value"] input');
    if (input === null) throw new Error('no entry');
    fireEvent.change(input, { target: { value: '-5' } });
    // `MODEL-2.1.24` makes the amount a whole number at least zero. The record correctly keeps
    // 15; the entry, unlike every buffered number, replaces what was typed with the committed
    // text and says nothing about why.
    expect(storedValue(container)).toEqual({ amount: 15, unit: 'minutes' });
    expect(input.value).toBe('-5');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(
      container.querySelector('[data-binding="f_value"] [role="alert"]')?.textContent ?? '',
      'a refused duration entry is explained',
    ).not.toBe('');

    fireEvent.change(input, { target: { value: '1.5' } });
    expect(storedValue(container)).toEqual({ amount: 15, unit: 'minutes' });
    expect(input.value).toBe('1.5');
    expect(
      container.querySelector('[data-binding="f_value"] [role="alert"]')?.textContent ?? '',
      'a fractional duration entry is explained',
    ).not.toBe('');
  });
});

describe('a media_ref control', () => {
  it('is described by the hint the adapter paints for it', () => {
    const schema = schemaFor(
      'media_capture',
      { primitive: 'media_ref' },
      { field: { descriptionKey: 'l.value' } },
    );
    const { container } = mountControl(
      'media_capture',
      { primitive: 'media_ref' },
      { schema, initialValues: { f_value: null } },
    );
    const hint = container.querySelector<HTMLElement>('[data-binding="f_value"] p.ax-hint');
    if (hint === null) throw new Error('the adapter painted no hint');
    const output = container.querySelector<HTMLElement>('[data-binding="f_value"] output');
    if (output === null) throw new Error('the control painted no value');
    // `MediaListEntry` names both the hint and the painted failure; this entry names both too so
    // a reader who lands on the value hears the field's help text and its failure.
    const describedBy = (output.getAttribute('aria-describedby') ?? '').split(' ');
    expect(describedBy).toContain(hint.id);
    expect(describedBy).toContain('contract-f_value@error');
    expect(output.getAttribute('aria-invalid')).toBe('true');
  });
});

describe('a signature field on a page with no signer', () => {
  it('says why the reader cannot sign here', () => {
    const schema = schemaFor('signature_capture', { primitive: 'signature_ref' });
    // No `HostActions` provider at all: the reference host has no signer, which is the offline
    // build. The control falls back to the value and offers no action, so the only thing that
    // could tell the reader the capability is missing is a sentence beside it.
    const { container } = mountControl(
      'signature_capture',
      { primitive: 'signature_ref' },
      { schema, initialValues: { f_value: null } },
    );
    expect(
      container.querySelector('[data-binding="f_value"] .ax-hint')?.textContent ?? '',
      'a page that cannot sign states it',
    ).not.toBe('');
  });
});
