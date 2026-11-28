// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, useForm, useFormState } from '@azx-pbc/axiom-react';
import type { RenderTranslate } from '@azx-pbc/axiom-react';
import type { ReactElement } from 'react';
import { RenderedForm } from '@azx-pbc/axiom-web';

/**
 * A single record placed by the layout paints as one group of member controls.
 *
 * The record has exactly one instance, so the two members bind by their own identifiers inside the
 * container's value. Its `visible` rule governs whether any member is painted at all, and its
 * `onHide: 'exclude'` governs the submission. A `required` rule on a member is a fact about that
 * member: it binds only while the record is on the screen.
 */

afterEach(cleanup);

const TRANSLATE: RenderTranslate = (key) => key;

const FIELDS: CompiledSchema['fields'] = [
  {
    fieldId: 'f_has_vehicle',
    primitive: 'boolean',
    control: 'switch',
    labelKey: 'field.has_vehicle',
  },
  {
    fieldId: 'f_vehicle',
    primitive: 'record',
    labelKey: 'field.vehicle',
    onHide: 'exclude',
    fields: [
      { fieldId: 'f_vin', primitive: 'string', control: 'text', labelKey: 'field.vin' },
      { fieldId: 'f_plate', primitive: 'string', control: 'text', labelKey: 'field.plate' },
    ],
  },
];

const COMPILED: CompiledSchema = {
  schemaId: 'web_single_record',
  schemaVersion: 1,
  exprVersion: 1,
  fields: FIELDS,
  rules: [
    {
      ruleId: 'r_vehicle_visible',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_vehicle',
      evaluateOn: 'client',
      expr: { kind: 'path', path: 'f_has_vehicle' },
    },
    {
      ruleId: 'r_vin_required',
      kind: 'required',
      scope: 'field',
      fieldId: 'f_vin',
      evaluateOn: 'client',
      expr: { kind: 'literal', domain: 'boolean', value: true },
    },
  ],
  layout: [
    {
      kind: 'section',
      titleKey: 'layout.vehicle',
      columns: 1,
      children: [{ kind: 'field', fieldId: 'f_vehicle', colSpan: 1 }],
    },
  ],
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_has_vehicle', access: 'read_write' },
  { fieldId: 'f_vehicle', access: 'read_write' },
  { fieldId: 'f_vin', access: 'read_write' },
  { fieldId: 'f_plate', access: 'read_write' },
];

const values = (hasVehicle: boolean, vin: WireValue): Readonly<Record<string, WireValue>> => ({
  f_has_vehicle: hasVehicle,
  f_vehicle: { f_vin: vin, f_plate: 'PLATE-1' },
});

function Harness(props: {
  readonly onExport: (submission: Readonly<Record<string, unknown>>) => void;
}): ReactElement {
  const form = useForm();
  const state = useFormState();
  return (
    <>
      <RenderedForm fields={FIELDS} translate={TRANSLATE} />
      <button type="button" onClick={() => props.onExport(form.exportSubmission())}>
        Export
      </button>
      <p data-testid="verdict">{state.verdict}</p>
      <ul data-testid="blockers">
        {state.blockers.map((blocker, index) => (
          <li key={`${String(index)}:${blocker.kind}`}>
            {blocker.kind === 'required' ? blocker.fieldId : blocker.kind}
          </li>
        ))}
      </ul>
    </>
  );
}

function mount(initialValues: Readonly<Record<string, WireValue>>): {
  readonly exports: Readonly<Record<string, unknown>>[];
} {
  const exports: Readonly<Record<string, unknown>>[] = [];
  render(
    <FormProvider compiled={COMPILED} initialValues={initialValues} access={ACCESS}>
      <Harness onExport={(submission) => exports.push(submission)} />
    </FormProvider>,
  );
  return { exports };
}

/** The input a control painted for this binding, refusing anything but a text input. */
function inputOf(fieldId: string): HTMLInputElement {
  const element = document.querySelector(`[data-binding="${fieldId}"] input`);
  if (!(element instanceof HTMLInputElement)) throw new Error(`${fieldId} painted no input`);
  return element;
}

function exported(values: readonly Readonly<Record<string, unknown>>[]): unknown {
  fireEvent.click(screen.getByRole('button', { name: 'Export' }));
  return values.at(-1);
}

describe('a single record placed by the layout', () => {
  it('paints no member while its visible rule fails, and submits no member value', () => {
    const { exports } = mount(values(false, 'VIN-1'));

    expect(document.querySelector('[data-record="f_vehicle"]')).toBeNull();
    expect(document.querySelector('[data-binding="f_vin"]')).toBeNull();
    expect(document.querySelector('[data-binding="f_plate"]')).toBeNull();

    const submission = exported(exports);
    expect(submission).not.toHaveProperty('f_vehicle');
    // A hidden member's requirement does not block the record it is not on.
    expect(screen.getByTestId('verdict').textContent).toBe('SUBMIT');
    expect(screen.getByTestId('blockers').textContent).toBe('');
  });

  it('paints both members bound to their own paths when the rule reveals the record', () => {
    const { exports } = mount(values(true, 'VIN-1'));

    const group = document.querySelector('[data-record="f_vehicle"]');
    expect(group).not.toBeNull();
    expect(group?.querySelector('legend')?.textContent).toBe('field.vehicle');
    expect(inputOf('f_vin').value).toBe('VIN-1');
    expect(inputOf('f_plate').value).toBe('PLATE-1');

    fireEvent.change(inputOf('f_vin'), { target: { value: 'VIN-2' } });
    expect(exported(exports)).toEqual({
      f_has_vehicle: true,
      f_vehicle: { f_vin: 'VIN-2', f_plate: 'PLATE-1' },
    });
  });

  it('binds a member requirement only while the record is revealed', () => {
    mount(values(false, null));
    expect(screen.getByTestId('verdict').textContent).toBe('SUBMIT');
    expect(screen.getByTestId('blockers').textContent).toBe('');
    cleanup();

    mount(values(true, null));
    expect(screen.getByTestId('verdict').textContent).toBe('BLOCKED');
    expect(screen.getByTestId('blockers').textContent).toBe('f_vin');
  });
});
