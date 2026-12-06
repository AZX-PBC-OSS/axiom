// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { FormProvider, useField, useFormState } from '@azx-pbc/axiom-react';
import type { FieldProps } from '@azx-pbc/axiom-react';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import {
  ACCESS,
  FIELDS,
  SCHEMA,
  VALUES,
  cleanup,
  e,
  fireEvent,
  render,
  screen,
} from './support.js';
import { AnnouncedSummary, TextField } from './host.js';

afterEach(cleanup);

/**
 * The name, description and state a control announces.
 *
 * The library owns the relation ids and the state booleans; the host owns the elements. These
 * cases assert the pair agrees: every control has a name, a failure is described by the element
 * that carries its text, and a field the visibility rules hide contributes no control and no
 * announced failure.
 */

function FieldObserver(props: {
  readonly fieldId: string;
  readonly rowKey?: string | number;
  readonly log: Map<string, FieldProps>;
}): ReactElement {
  const field = useField(props.fieldId, props.rowKey);
  props.log.set(field.bindingKey, field);
  return e('span', { 'data-binding': field.bindingKey });
}

function mountFieldObservers(ids: readonly string[]): Map<string, FieldProps> {
  const log = new Map<string, FieldProps>();
  render(
    e(
      FormProvider,
      {
        compiled: SCHEMA,
        initialValues: VALUES,
        access: ACCESS,
        showErrors: 'touched',
        maskedDisplay: { [FIELDS.masked]: '•••' },
        idPrefix: 'p',
      },
      e('div', null, ...ids.map((fieldId) => e(FieldObserver, { key: fieldId, fieldId, log }))),
    ),
  );
  return log;
}

const SATISFIED: Readonly<Record<string, WireValue>> = {
  ...VALUES,
  f_note: 'recorded',
  f_unicode_rows: [
    { f_unicode_id: 'مطبخ', f_unicode_value: 'arabic' },
    { f_unicode_id: '👩🏽‍🍳', f_unicode_value: 'emoji' },
    { f_unicode_id: 'r1', f_unicode_value: 'plain' },
    { f_unicode_id: 'r1.error', f_unicode_value: 'forged suffix' },
  ],
};

describe('an accessible name', () => {
  it('is carried by every visible control', () => {
    render(
      e(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: VALUES,
          access: ACCESS,
          showErrors: 'touched',
          maskedDisplay: { [FIELDS.masked]: '•••' },
          idPrefix: 'p',
        },
        e(
          'form',
          null,
          e(TextField, { fieldId: FIELDS.name }),
          e(TextField, { fieldId: FIELDS.note }),
          e(TextField, { fieldId: FIELDS.qty }),
          e(TextField, { fieldId: FIELDS.disabled }),
          e(TextField, { fieldId: FIELDS.readOnly }),
          e(TextField, { fieldId: FIELDS.masked }),
          e(TextField, { fieldId: FIELDS.deferred }),
        ),
      ),
    );
    const inputs = [...document.querySelectorAll('input')];
    expect(inputs.length).toBe(7);
    for (const input of inputs) {
      expect(input.labels?.length, input.id).toBe(1);
      expect(input.labels?.[0]?.textContent?.trim()).not.toBe('');
      expect(input.labels?.[0]?.control).toBe(input);
    }
    // The name is the translated label, not the binding key or the field id.
    expect(screen.getByLabelText('Note')).toBeDefined();
    expect(screen.getByLabelText('Quantity')).toBeDefined();
  });
});

describe('the failure relation', () => {
  it('describes an invalid control by the element that carries its text', () => {
    render(
      e(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: VALUES,
          access: ACCESS,
          showErrors: 'touched',
          idPrefix: 'p',
        },
        e(TextField, { fieldId: FIELDS.note }),
      ),
    );
    const input = screen.getByLabelText('Note') as HTMLInputElement;
    expect(input.getAttribute('aria-required')).toBe('true');
    // `onChange` reveals only once the binding was changed or touched: an untouched opening
    // value that fails a rule is not announced as invalid, and the help text is the relation.
    expect(input.getAttribute('aria-invalid')).toBe('false');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(document.querySelector('[aria-live="polite"]')).toBeNull();
    const helpId = String(input.getAttribute('aria-describedby'));
    expect(document.getElementById(helpId)?.textContent).toBe('A short note');

    fireEvent.blur(input);

    expect(input.getAttribute('aria-invalid')).toBe('true');
    const errorId = input.getAttribute('aria-describedby');
    expect(errorId).not.toBeNull();
    expect(errorId).not.toBe(helpId);
    const errorText = document.getElementById(String(errorId));
    expect(errorText?.textContent).toBe('required:missing');
    expect(errorText?.getAttribute('aria-live')).toBe('polite');
    expect(errorText?.getAttribute('role')).toBeNull();
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('swaps the description for the failure and back as the value settles', () => {
    render(
      e(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: VALUES,
          access: ACCESS,
          showErrors: 'touched',
          idPrefix: 'p',
        },
        e(TextField, { fieldId: FIELDS.note }),
      ),
    );
    const input = screen.getByLabelText('Note') as HTMLInputElement;
    fireEvent.blur(input);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const errorId = String(input.getAttribute('aria-describedby'));
    expect(document.getElementById(errorId)?.textContent).toBe('required:missing');

    fireEvent.change(input, { target: { value: 'recorded' } });
    expect(input.getAttribute('aria-invalid')).toBe('false');
    const descriptionId = input.getAttribute('aria-describedby');
    expect(descriptionId).not.toBeNull();
    expect(descriptionId).not.toBe(errorId);
    expect(document.getElementById(String(descriptionId))?.textContent).toBe('A short note');
    // The failure element is gone, so the old relation cannot point at a ghost.
    expect(document.getElementById(errorId)).toBeNull();
  });
});

describe('required, disabled and read-only state', () => {
  it('exposes the state the element attribute announces', () => {
    const fields = mountFieldObservers([
      FIELDS.note,
      FIELDS.disabled,
      FIELDS.readOnly,
      FIELDS.deferred,
    ]);
    const note = fields.get(FIELDS.note);
    const disabled = fields.get(FIELDS.disabled);
    const readOnly = fields.get(FIELDS.readOnly);
    const deferred = fields.get(FIELDS.deferred);

    expect(note?.a11y.required).toBe(true);
    expect(note?.required).toBe(true);
    expect(disabled?.a11y.disabled).toBe(true);
    expect(disabled?.enabled).toBe(false);
    expect(disabled?.a11y.required).toBe(false);
    expect(readOnly?.a11y.readOnly).toBe(true);
    expect(readOnly?.a11y.disabled).toBe(false);
    expect(readOnly?.access).toBe('read_only');
    expect(readOnly?.disabled).toBe(false);
    // A deferred server check at rest is an error the device has not decided, not a control
    // waiting for an answer: `busy` is true only while a submission is in flight.
    expect(deferred?.errors.map((error) => error.kind)).toEqual(['deferred']);
    expect(deferred?.showError).toBe(false);
    expect(deferred?.a11y.busy).toBe(false);
    expect(deferred?.a11y.invalid).toBe(false);
  });

  it('paints the element attributes the binding states', () => {
    render(
      e(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: VALUES,
          access: ACCESS,
          showErrors: 'touched',
          maskedDisplay: { [FIELDS.masked]: '•••' },
          idPrefix: 'p',
        },
        e(
          'form',
          null,
          e(TextField, { fieldId: FIELDS.disabled }),
          e(TextField, { fieldId: FIELDS.readOnly }),
          e(TextField, { fieldId: FIELDS.deferred }),
        ),
      ),
    );
    const disabled = screen.getByLabelText('Disabled field') as HTMLInputElement;
    const readOnly = screen.getByLabelText('Read only field') as HTMLInputElement;
    const deferred = screen.getByLabelText('Deferred field') as HTMLInputElement;
    expect(disabled.disabled).toBe(true);
    expect(readOnly.readOnly).toBe(true);
    // A read-only control must stay focusable and copyable; `disabled` would remove it from the
    // tab order and make a reader hear "unavailable" instead of "read only".
    expect(readOnly.disabled).toBe(false);
    // A deferred check is not a loading state: the control announces neither busy nor invalid.
    expect(deferred.getAttribute('aria-busy')).toBe('false');
    expect(deferred.getAttribute('aria-invalid')).toBe('false');
  });

  it('shows the host’s masked display instead of the withheld value', () => {
    const fields = mountFieldObservers([FIELDS.masked]);
    const masked = fields.get(FIELDS.masked);
    expect(masked?.access).toBe('masked');
    expect(masked?.value).toBeUndefined();
    expect(masked?.text).toBe('•••');
  });
});

describe('a field the visibility rules hide', () => {
  it('contributes no control and no announced failure', () => {
    const log = new Map<string, FieldProps>();
    const { container } = render(
      e(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: SATISFIED,
          access: ACCESS,
          showErrors: 'touched',
          idPrefix: 'p',
        },
        e(
          'form',
          null,
          e(TextField, { fieldId: FIELDS.hiddenRequired }),
          e(TextField, { fieldId: FIELDS.hiddenValidate }),
          e(TextField, { fieldId: FIELDS.note }),
          e(AnnouncedSummary, null),
          e(FieldObserver, { fieldId: FIELDS.hiddenRequired, log }),
          e(FieldObserver, { fieldId: FIELDS.hiddenValidate, log }),
        ),
      ),
    );

    const hiddenRequired = log.get(FIELDS.hiddenRequired);
    const hiddenValidate = log.get(FIELDS.hiddenValidate);
    expect(hiddenRequired?.visible).toBe(false);
    expect(hiddenRequired?.showError).toBe(false);
    expect(hiddenRequired?.a11y.invalid).toBe(false);
    expect(hiddenValidate?.visible).toBe(false);
    expect(hiddenValidate?.showError).toBe(false);
    expect(hiddenValidate?.a11y.invalid).toBe(false);

    // Nothing for either hidden binding was painted, so nothing can announce a requirement or a
    // failure the user could never see or repair.
    expect(screen.queryByLabelText('Hidden required')).toBeNull();
    expect(screen.queryByLabelText('Hidden validate')).toBeNull();
    expect(container.textContent).not.toContain('Hidden required');
    expect(container.textContent).not.toContain('Hidden validate');

    // The one announcement region states no hidden binding and no missing requirement.
    const summary = screen.getByRole('alert');
    expect(summary.textContent).not.toContain('f_hidden_required');
    expect(summary.textContent).not.toContain('f_hidden_validate');
    expect(summary.querySelector('[data-missing]')).toBeNull();
  });

  it('does not let a hidden required value block readiness', () => {
    // `f_note` and the unicode member are satisfied, and the only unsatisfied requirement is on
    // a field a `visible` rule decides never shows. A form must not refuse to submit for a value
    // no reader can supply or see named.
    function Ready(): ReactElement {
      const summary = useFormState();
      return e('span', { 'data-ready': String(summary.verdict === 'SUBMIT') });
    }
    render(
      e(
        FormProvider,
        {
          compiled: SCHEMA,
          initialValues: SATISFIED,
          access: ACCESS,
          showErrors: 'touched',
          idPrefix: 'p',
        },
        e(Ready, null),
      ),
    );
    expect(document.querySelector('[data-ready]')?.getAttribute('data-ready')).toBe('true');
  });
});
