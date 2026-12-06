// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CompiledRule, CompiledSchema } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField, useForm, useFormState } from '@azx-pbc/axiom-react';
import type { FieldProps, FormHandle, FormSummary } from '@azx-pbc/axiom-react';

afterEach(cleanup);

/**
 * A form that discovers its fields as the user answers.
 *
 * The host unmounts a control the binding says is not visible — that is the documented paint
 * path — but the record keeps the value. A field hidden by a `visible` rule and then shown
 * again must come back as it was: the same value, the same revealed failure, and the same
 * place in the submission projection. A hidden binding's failure is not announced while it is
 * off the screen, and the projection excludes it under `onHide: "exclude"`.
 */

const SHOW = (): CompiledRule['expr'] => ({ kind: 'path', path: 'f_show' });

/** `f_extra` is on screen while `f_show` passes, and valid only while it reads `ok`. */
const SCHEMA: CompiledSchema = {
  schemaId: 'react_discovery_fixture',
  schemaVersion: 1,
  exprVersion: 1,
  onHide: 'exclude',
  fields: [
    { fieldId: 'f_show', primitive: 'boolean', control: 'checkbox' },
    { fieldId: 'f_extra', primitive: 'string', control: 'text' },
  ],
  rules: [
    {
      ruleId: 'r_extra_visible',
      kind: 'visible',
      scope: 'field',
      fieldId: 'f_extra',
      evaluateOn: 'client',
      expr: SHOW(),
    },
    {
      ruleId: 'r_extra_ok',
      kind: 'validate',
      scope: 'field',
      fieldId: 'f_extra',
      severity: 'block',
      evaluateOn: 'client',
      messageKey: 'validate.extra_ok',
      expr: {
        kind: 'compare',
        op: '==',
        args: [
          { kind: 'path', path: 'f_extra' },
          { kind: 'literal', domain: 'string', value: 'ok' },
        ],
      },
    },
  ],
};

const ACCESS = [
  { fieldId: 'f_show', access: 'read_write' },
  { fieldId: 'f_extra', access: 'read_write' },
] as const;

interface Log {
  readonly fields: Map<string, FieldProps>;
  readonly summaries: Map<string, FormSummary>;
}

function createLog(): Log {
  return { fields: new Map(), summaries: new Map() };
}

/**
 * One control that a host paints only while the binding says it is visible.
 *
 * This is the shape the guide documents: `field.visible` decides whether the element exists,
 * and the value it shows is the binding's, not the component's.
 */
function DiscoveryReader({ log }: { readonly log: Log }): ReactElement {
  const field = useField('f_extra');
  const summary = useFormState();
  log.fields.set('f_extra', field);
  log.summaries.set('current', summary);
  if (!field.visible) return <span data-testid="off-screen" />;
  return (
    <div>
      <label htmlFor={field.a11y.controlId}>Extra</label>
      <input
        id={field.a11y.controlId}
        data-testid="extra"
        value={field.text}
        aria-invalid={field.a11y.invalid}
        aria-describedby={field.a11y.errorId}
        onChange={(event) => {
          field.onChange(event.target.value);
        }}
        onBlur={field.onBlur}
      />
      {field.showError ? (
        <p id={field.a11y.errorId} role="alert">
          {field.errors.map((error) => error.kind).join(', ')}
        </p>
      ) : null}
    </div>
  );
}

interface HarnessProps {
  readonly log: Log;
  readonly show: boolean;
}

/** A persistent provider with one `f_show` control, so the session survives the hide. */
function Harness({ log, show }: HarnessProps): ReactElement {
  return (
    <FormProvider
      compiled={SCHEMA}
      initialValues={{ f_show: show, f_extra: 'bad' }}
      access={ACCESS}
      showErrors="touched"
      idPrefix="form"
    >
      <ShowReader />
      <DiscoveryReader log={log} />
    </FormProvider>
  );
}

function ShowReader(): ReactElement {
  const show = useField('f_show');
  return (
    <button
      type="button"
      data-testid="show"
      onClick={() => {
        show.setValue(!show.value);
      }}
    />
  );
}

function extraOf(log: Log): FieldProps {
  const field = log.fields.get('f_extra');
  if (field === undefined) throw new Error('f_extra never rendered');
  return field;
}

describe('a field a visible rule takes off the screen', () => {
  it('unmounts the control while the value survives, and restores the revealed failure', () => {
    const log = createLog();
    render(<Harness log={log} show />);

    // Shown, with its opening value and a failure no display rule has revealed yet.
    expect(screen.getByTestId('extra')).toBeDefined();
    expect(extraOf(log).value).toBe('bad');
    expect(extraOf(log).invalid).toBe(true);
    expect(extraOf(log).showError).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();

    // A change is the visit `touched` waits for, so the failure is revealed. The value has to
    // move: writing the value already held is a change of provenance, not a visit.
    act(() => {
      extraOf(log).onChange('worse');
    });
    expect(screen.getByRole('alert').textContent).toBe('validate');
    expect(screen.getByTestId('extra').getAttribute('aria-invalid')).toBe('true');

    // Hiding unmounts the control but does not take the value out of the record.
    act(() => {
      screen.getByTestId('show').click();
    });
    expect(screen.queryByTestId('extra')).toBeNull();
    expect(screen.getByTestId('off-screen')).toBeDefined();
    expect(extraOf(log).visible).toBe(false);
    expect(extraOf(log).value).toBe('worse');
    expect(extraOf(log).text).toBe('worse');
    // Off the screen, the failure is not announced and not in the summary's error list.
    expect(extraOf(log).showError).toBe(false);
    expect(log.summaries.get('current')?.errors).toEqual([]);

    // Showing it again restores the same value and the same revealed failure.
    act(() => {
      screen.getByTestId('show').click();
    });
    expect(screen.getByTestId('extra')).toBeDefined();
    expect(extraOf(log).visible).toBe(true);
    expect(extraOf(log).value).toBe('worse');
    // The re-shown control kept the value it opened with, and the visit that revealed the
    // failure survives the unmount, so the failure is painted again without a second write.
    expect(extraOf(log).touched).toBe(true);
    expect(extraOf(log).showError).toBe(true);
    expect(screen.getByRole('alert').textContent).toBe('validate');
    expect(screen.getByTestId('extra').getAttribute('aria-invalid')).toBe('true');
    expect(log.summaries.get('current')?.errors.map((error) => error.kind)).toEqual(['validate']);
  });

  it('excludes the hidden value from the submission projection and includes it again', () => {
    const log = createLog();
    const handles = new Map<string, FormHandle>();
    function HandleReader(): ReactElement {
      handles.set('current', useForm());
      return <span />;
    }
    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{ f_show: true, f_extra: 'bad' }}
        access={ACCESS}
        showErrors="touched"
      >
        <HandleReader />
        <ShowReader />
        <DiscoveryReader log={log} />
      </FormProvider>,
    );

    const projectionOf = (): Record<string, unknown> => {
      const handle = handles.get('current');
      if (handle === undefined) throw new Error('the handle never rendered');
      return { ...handle.exportSubmission() };
    };

    // `onHide: "exclude"` drops the value from the projection while the field is off the screen.
    expect(projectionOf()).toMatchObject({ f_show: true, f_extra: 'bad' });

    act(() => {
      screen.getByTestId('show').click();
    });
    expect(extraOf(log).visible).toBe(false);
    expect(projectionOf()).not.toHaveProperty('f_extra');
    // The record still holds the value the projection withheld, so showing it again returns it.
    expect(extraOf(log).value).toBe('bad');

    act(() => {
      screen.getByTestId('show').click();
    });
    expect(projectionOf()).toMatchObject({ f_show: true, f_extra: 'bad' });
  });
});
