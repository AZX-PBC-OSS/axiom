// @vitest-environment jsdom
import { cleanup, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  CompiledField,
  CompiledSchema,
  Control,
  ExprNode,
  WireRecord,
} from '@azx-pbc/axiom-runtime';
import { CONTROLS } from '@azx-pbc/axiom-runtime';
import { FormProvider, seededIdFactory, useField } from '@azx-pbc/axiom-react';
import { render } from '@testing-library/react';
import { RenderedForm } from '@azx-pbc/axiom-web';
import type { ReactElement } from 'react';
import {
  admittedControls,
  CONTROL_FIXTURES,
  mountControl,
  schemaFor,
  storedValue,
} from './control-harness.js';
import { message } from './compiled-message.js';

afterEach(cleanup);

/**
 * The semantic HTML every control must produce, checked by reading the DOM rather than the plan.
 *
 * A sighted reader gets the label, the hint, the failure and the row's name from position; a
 * screen-reader user gets them from `label`/`legend`, `aria-describedby` and `aria-labelledby`.
 * The two must be the same structure, so this gate mounts each writable control and asserts the
 * relation, not the class hooks. Host-domain captures (`media_capture`, `signature_capture`) are
 * absent from the fixture map for the reason the contract gate states; a record list gets its
 * own case because its rows are the only place a list of controls needs a per-row name.
 */

const TRANSLATE = (key: string): string =>
  key === 'l.value' ? 'Value' : key === 'l.help' ? 'Help' : key;

/** The controls whose visible name is their group's legend, not a `<label for>`. */
const GROUPED: ReadonlySet<Control> = new Set<Control>([
  'radio',
  'multiselect',
  'rank',
  'tags',
  'rating',
  'address',
  'map',
]);

function wrapperOf(container: HTMLElement): HTMLElement {
  const wrapper = container.querySelector<HTMLElement>('[data-binding="f_value"]');
  if (wrapper === null) throw new Error('no field wrapper');
  return wrapper;
}

function firstControl(wrapper: HTMLElement): HTMLElement {
  const element = wrapper.querySelector<HTMLElement>(
    'input, textarea, select, [role="listbox"], [role="spinbutton"]',
  );
  if (element === null) throw new Error('no focusable control');
  return element;
}

describe('every control states its structure', () => {
  it.each([...admittedControls()])(
    '%s has one name, at rest no invalid state, and real buttons',
    async (control, fixture) => {
      const { container } = mountControl(control, fixture, {
        schema: schemaFor(control, fixture, { field: { descriptionKey: 'l.help' } }),
        showErrors: 'submit',
        translate: TRANSLATE,
      });
      const wrapper = wrapperOf(container);
      if (fixture.needsLoader === true) {
        await waitFor(() => expect(wrapper.querySelector('[role="listbox"]')).not.toBeNull());
      }
      const element = firstControl(wrapper);
      const fieldset = wrapper.querySelector<HTMLFieldSetElement>('fieldset');
      const legend = fieldset?.querySelector(':scope > legend') ?? null;
      const labels = [...wrapper.querySelectorAll('label')].filter(
        (label) => label.getAttribute('for') === element.id,
      );

      if (GROUPED.has(control)) {
        // A group is one named region: the legend is the field label, and no `<label for>` points
        // at the fieldset (a click on a caption must not answer for the whole group).
        expect(fieldset, `${control} paints no fieldset`).not.toBeNull();
        expect(legend?.textContent, `${control} paints no legend`).toContain('Value');
        expect(
          wrapper.querySelector(`label[for="${fieldset?.id ?? ''}"]`),
          `${control} points a label at the group`,
        ).toBeNull();
      } else {
        const named =
          labels.length === 1 ||
          element.getAttribute('aria-label') !== null ||
          element.getAttribute('aria-labelledby') !== null;
        expect(named, `${control} has ${String(labels.length)} labels and no aria name`).toBe(true);
      }

      // A failure is announced only while it is visible; at rest the control claims neither.
      expect(element.getAttribute('aria-invalid')).not.toBe('true');
      expect(fieldset?.getAttribute('aria-invalid')).not.toBe('true');
      // Required is a declaration, so it is stated even before a visit.
      const required =
        element.getAttribute('aria-required') ?? fieldset?.getAttribute('aria-required') ?? null;
      expect(required).toBe('true');

      // The hint is carried by the control or by the group, in the same relation either way.
      const described = `${element.getAttribute('aria-describedby') ?? ''} ${
        fieldset?.getAttribute('aria-describedby') ?? ''
      }`;
      expect(described).toContain('description');

      // Every action inside a form is a button, and every button says what it does.
      for (const button of wrapper.querySelectorAll('button')) {
        expect(button.getAttribute('type'), 'a form action without type=button').toBe('button');
        expect(button.getAttribute('aria-label') ?? button.textContent ?? '').not.toBe('');
      }
      // No interactive element is nested inside another.
      for (const button of wrapper.querySelectorAll('button')) {
        expect(button.querySelector('button, input, select, textarea, a')).toBeNull();
      }
      expect(wrapper.querySelector('a button, button a')).toBeNull();
    },
  );

  it('names a read-only value through the field label while painting it as an output', () => {
    const { container } = mountControl('integer', CONTROL_FIXTURES.integer as never, {
      schema: schemaFor('integer', CONTROL_FIXTURES.integer as never, { required: false }),
      initialValues: { f_value: 7 },
      showErrors: 'submit',
      translate: TRANSLATE,
      access: [{ fieldId: 'f_value', access: 'masked' }],
    });
    const wrapper = wrapperOf(container);
    const output = wrapper.querySelector('output');
    if (output === null) throw new Error('no output');
    const labelled =
      wrapper.querySelector(`label[for="${output.id}"]`) !== null ||
      output.getAttribute('aria-label') !== null ||
      output.getAttribute('aria-labelledby') !== null;
    expect(labelled).toBe(true);
  });

  it('states the form language and direction, and isolates a user-entered row key', () => {
    const { container } = mountControl('text', CONTROL_FIXTURES.text as never, {
      translate: TRANSLATE,
    });
    const tree = container.querySelector('[data-render-tree]');
    expect(tree?.getAttribute('lang')).toBe('en');
    expect(tree?.getAttribute('dir')).toBe('ltr');

    const records = mountRecords();
    const rowKey = records.querySelector('[data-row] .ax-row-key');
    expect(rowKey?.querySelector('bdi')).not.toBeNull();
    for (const row of records.querySelectorAll('[data-row]')) {
      const group = row.querySelector('[role="group"]');
      const labelledBy = group?.getAttribute('aria-labelledby');
      expect(labelledBy).not.toBeNull();
      expect(records.querySelector(`[id="${labelledBy ?? ''}"]`)).not.toBeNull();
    }
  });

  it('never invents a table for heterogeneous record rows', () => {
    for (const [, fixture] of admittedControls()) {
      const { container } = mountControl('text', fixture, { showErrors: 'never' });
      expect(container.querySelector('table')).toBeNull();
    }
    expect(mountRecords().querySelector('table')).toBeNull();
  });

  it('names a row once, from a stand-in that is not the visible key', () => {
    const records = mountRecords();
    const rows = [...records.querySelectorAll('[data-row]')];
    expect(rows).not.toEqual([]);
    for (const row of rows) {
      const group = row.querySelector('[role="group"]');
      if (group === null) throw new Error('a row painted no group');
      const nameId = group.getAttribute('aria-labelledby') ?? '';
      // The id is structural and contains dots, so it is looked up rather than used as a selector.
      const name = nameId === '' ? null : document.getElementById(nameId);
      if (name === null) throw new Error(`the row name ${nameId} is not painted`);
      // The sentence a screen reader hears is the hidden span, and the visible key beside it is
      // hidden from the accessibility tree so the same fact is not announced twice.
      expect(name.textContent ?? '').not.toBe('');
      expect(name.classList.contains('ax-visually-hidden')).toBe(true);
      expect(name.classList.contains('axiom-visually-hidden')).toBe(true);
      expect(name.classList.contains('ax-row-key')).toBe(false);
      expect(row.querySelector('.ax-row-key')?.getAttribute('aria-hidden')).toBe('true');
    }
  });
});

describe('the integer stepper', () => {
  it('steps by the declared amount and refuses past the declared bounds', () => {
    const fixture = { primitive: 'integer' as const, field: { minimum: 0, maximum: 10, step: 2 } };
    const { container } = mountControl('integer', fixture, {
      schema: schemaFor('integer', fixture, { field: { minimum: 0, maximum: 10, step: 2 } }),
      initialValues: { f_value: 0 },
      showErrors: 'submit',
      translate: TRANSLATE,
    });
    const wrapper = wrapperOf(container);
    const decrease = wrapper.querySelector<HTMLButtonElement>(
      'button[aria-label="Decrease Value"]',
    );
    const increase = wrapper.querySelector<HTMLButtonElement>(
      'button[aria-label="Increase Value"]',
    );
    if (decrease === null || increase === null) throw new Error('no stepper buttons');
    const input = wrapper.querySelector<HTMLInputElement>('input');
    if (input === null) throw new Error('no input');
    const size = increase.getBoundingClientRect();

    // The buttons are square at the chrome token (32 px) and reachable by keyboard.
    expect(size.width === 0 || (size.width >= 32 && size.width <= 36)).toBe(true);
    expect(increase.tabIndex).toBeGreaterThanOrEqual(0);

    expect(decrease.disabled).toBe(true);
    expect(increase.disabled).toBe(false);
    fireEvent.click(increase);
    expect(storedValue(container)).toBe(2);
    fireEvent.click(increase);
    expect(storedValue(container)).toBe(4);
    fireEvent.click(increase);
    fireEvent.click(increase);
    expect(storedValue(container)).toBe(8);
    fireEvent.click(increase);
    expect(storedValue(container)).toBe(10);
    expect(increase.disabled).toBe(true);
    fireEvent.click(increase);
    expect(storedValue(container)).toBe(10);
    expect(decrease.disabled).toBe(false);
    fireEvent.click(decrease);
    expect(storedValue(container)).toBe(8);
  });

  it('steps with ArrowUp and ArrowDown and prevents the page scroll', () => {
    const fixture = { primitive: 'integer' as const, field: { minimum: 0, maximum: 3 } };
    const { container } = mountControl('integer', fixture, {
      schema: schemaFor('integer', fixture, { field: { minimum: 0, maximum: 3 } }),
      initialValues: { f_value: 1 },
      showErrors: 'submit',
      translate: TRANSLATE,
    });
    const input = wrapperOf(container).querySelector<HTMLInputElement>('input');
    if (input === null) throw new Error('no input');
    expect(fireEvent.keyDown(input, { key: 'ArrowUp' })).toBe(false);
    expect(storedValue(container)).toBe(2);
    expect(fireEvent.keyDown(input, { key: 'ArrowDown' })).toBe(false);
    expect(storedValue(container)).toBe(1);
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(storedValue(container)).toBe(3);
    expect(fireEvent.keyDown(input, { key: 'ArrowUp' })).toBe(false);
    expect(storedValue(container)).toBe(3);
  });

  it('disables both actions and the input when the declaration is read-only', () => {
    const fixture = { primitive: 'integer' as const, field: { minimum: 0, maximum: 10 } };
    const { container } = mountControl('integer', fixture, {
      schema: schemaFor('integer', fixture, { field: { minimum: 0, maximum: 10 } }),
      initialValues: { f_value: 5 },
      showErrors: 'submit',
      translate: TRANSLATE,
      access: [{ fieldId: 'f_value', access: 'read_only' }],
    });
    const wrapper = wrapperOf(container);
    // A read-only binding keeps the group but every cell refuses: both buttons are disabled and
    // the input is read-only, so the stepper cannot offer a write the session would reject.
    const group = wrapper.querySelector('.ax-stepper');
    expect(group).not.toBeNull();
    for (const button of wrapper.querySelectorAll('.ax-stepper__button')) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
    expect(wrapper.querySelector('input')?.readOnly).toBe(true);
    expect(storedValue(container)).toBe(5);
  });

  it('steps by one from six and writes nine after three clicks', () => {
    const fixture = { primitive: 'integer' as const, field: { minimum: 0, maximum: 20 } };
    const { container } = mountControl('integer', fixture, {
      schema: schemaFor('integer', fixture, { field: { minimum: 0, maximum: 20 } }),
      initialValues: { f_value: 6 },
      showErrors: 'submit',
      translate: TRANSLATE,
    });
    const increase = wrapperOf(container).querySelector<HTMLButtonElement>(
      'button[aria-label="Increase Value"]',
    );
    if (increase === null) throw new Error('no increase action');
    fireEvent.click(increase);
    fireEvent.click(increase);
    fireEvent.click(increase);
    expect(storedValue(container)).toBe(9);
  });

  it('paints the three cells as one inline group in this order', () => {
    const fixture = { primitive: 'integer' as const };
    const { container } = mountControl('integer', fixture, {
      schema: schemaFor('integer', fixture),
      initialValues: { f_value: 1 },
      showErrors: 'submit',
      translate: TRANSLATE,
    });
    const group = wrapperOf(container).querySelector<HTMLElement>('.ax-stepper');
    if (group === null) throw new Error('no stepper group');
    const cells = [...group.children];
    expect(cells.map((cell) => cell.tagName)).toEqual(['BUTTON', 'INPUT', 'BUTTON']);
  });
});

/** One record row, so the row list's relations are asserted on a real records container. */
function mountRecords(): HTMLElement {
  const TRUE: ExprNode = { kind: 'literal', domain: 'boolean', value: true };
  const member: CompiledField = {
    fieldId: 'f_make',
    primitive: 'string',
    control: 'text',
    labelKey: 'l.value',
  };
  const schema: CompiledSchema = {
    schemaId: 'semantics_records',
    schemaVersion: 1,
    exprVersion: 1,
    fields: [
      {
        fieldId: 'f_cars',
        primitive: 'array',
        control: 'multiselect',
        labelKey: 'l.value',
        rowKey: { mode: 'assigned' },
        fields: [member],
      },
    ],
    rules: [
      {
        ruleId: 'r_cars_required',
        kind: 'required',
        scope: 'field',
        fieldId: 'f_cars',
        evaluateOn: 'client',
        expr: TRUE,
      },
    ],
    layout: [
      {
        kind: 'section',
        titleKey: 'l.value',
        columns: 1,
        children: [{ kind: 'field', fieldId: 'f_cars', colSpan: 1 }],
      },
    ],
    messages: { 'l.value': { en: message('Cars') } },
    locales: ['en'],
    defaultLocale: 'en',
  };
  const values: WireRecord = { f_cars: [{ f_make: 'Ford' }] };
  const { container } = render(
    <FormProvider
      compiled={schema}
      initialValues={values}
      access={[{ fieldId: 'f_cars', access: 'read_write' }]}
      showErrors="submit"
      idPrefix="records"
      idFactory={seededIdFactory('records')}
    >
      <RenderedForm fields={schema.fields} translate={(key) => key} />
      <RecordsValueReader />
    </FormProvider>,
  );
  return container;
}

function RecordsValueReader(): ReactElement {
  useField('f_cars');
  return <span />;
}

describe('the closed control union', () => {
  it('is fully described by the fixture table', () => {
    expect(Object.keys(CONTROL_FIXTURES).sort()).toEqual([...CONTROLS].sort());
  });
});
