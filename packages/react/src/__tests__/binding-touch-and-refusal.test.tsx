// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { FormProvider, useField, useForm, useFormState } from '@azx-pbc/axiom-react';
import type { FieldProps, FormHandle, FormSummary } from '@azx-pbc/axiom-react';
import { ACCESS, INITIAL_VALUES, SCHEMA } from './form-fixture.js';
import { HOOKS_ACCESS, HOOKS_SCHEMA, HOOKS_VALUES } from './hooks-fixture.js';

afterEach(cleanup);

/**
 * A binding's `onBlur` and the refused entry a later write answers.
 *
 * Both are session facts the engine does not own, and both are stated as contracts on the
 * binding: a blur is a no-op on a binding no user write reaches, and the next successful write
 * to a binding clears the entry the session refused. A programmatic write through the handle is
 * still a write to that binding.
 */

interface Log {
  readonly fields: Map<string, FieldProps>;
  readonly summaries: Map<string, FormSummary>;
  readonly handles: Map<string, FormHandle>;
}

function createLog(): Log {
  return { fields: new Map(), summaries: new Map(), handles: new Map() };
}

function FieldReader({
  fieldId,
  rowKey,
  log,
}: {
  readonly fieldId: string;
  readonly rowKey?: string;
  readonly log: Log;
}): ReactElement {
  const field = useField(fieldId, rowKey);
  log.fields.set(field.bindingKey, field);
  return <span data-testid={field.bindingKey} />;
}

function SummaryReader({ log }: { readonly log: Log }): ReactElement {
  log.summaries.set('current', useFormState());
  return <span data-testid="summary" />;
}

function HandleReader({ log }: { readonly log: Log }): ReactElement {
  log.handles.set('current', useForm());
  return <span data-testid="handle" />;
}

function fieldOf(log: Log, key: string): FieldProps {
  const field = log.fields.get(key);
  if (field === undefined) throw new Error(`${key} never rendered`);
  return field;
}

function handleOf(log: Log): FormHandle {
  const handle = log.handles.get('current');
  if (handle === undefined) throw new Error('the handle never rendered');
  return handle;
}

describe('a blur on a binding no user write reaches', () => {
  it('does not mark a writer-owned value touched, though its access permits a write', () => {
    const log = createLog();
    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={INITIAL_VALUES}
        // `f_total` is owned by the `r_total` compute rule. Read-write access is what makes the
        // refusal the ownership guard's rather than the access answer's.
        access={[
          ...ACCESS.filter((entry) => entry.fieldId !== 'f_total'),
          { fieldId: 'f_total', access: 'read_write' },
        ]}
        showErrors="touched"
      >
        <SummaryReader log={log} />
        <FieldReader fieldId="f_total" log={log} />
      </FormProvider>,
    );

    const total = fieldOf(log, 'f_total');
    // The control is enabled by its access, but no write reaches it: `mayWrite` is the answer.
    expect(total.enabled).toBe(true);
    expect(total.mayWrite).toBe(false);

    act(() => {
      total.onBlur();
    });

    expect(fieldOf(log, 'f_total').touched).toBe(false);
    expect(log.summaries.get('current')?.touchedFields).not.toContain('f_total');
  });

  it('does not mark a captured signature touched, though its access permits a write', () => {
    const log = createLog();
    render(
      <FormProvider
        compiled={HOOKS_SCHEMA}
        initialValues={HOOKS_VALUES}
        access={HOOKS_ACCESS.map((entry) =>
          entry.fieldId === 'f_signature'
            ? { fieldId: 'f_signature', access: 'read_write' as const }
            : entry,
        )}
        showErrors="touched"
      >
        <FieldReader fieldId="f_signature" log={log} />
      </FormProvider>,
    );

    const signature = fieldOf(log, 'f_signature');
    expect(signature.enabled).toBe(true);
    expect(signature.mayWrite).toBe(false);

    act(() => {
      signature.onBlur();
    });

    expect(fieldOf(log, 'f_signature').touched).toBe(false);
  });
});

describe('a refused entry', () => {
  it('is cleared by a later successful write through the handle', () => {
    const log = createLog();
    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{
          ...INITIAL_VALUES,
          f_rows: [
            { f_row_key: 'row_0', f_row_value: 'zero' },
            { f_row_key: 'row_1', f_row_value: 'one' },
          ],
        }}
        access={[...ACCESS, { fieldId: 'f_row_key', access: 'read_write' }]}
      >
        <HandleReader log={log} />
        <FieldReader fieldId="f_row_key" rowKey="row_1" log={log} />
      </FormProvider>,
    );

    const key = 'f_row_key@string:row_1';
    act(() => {
      // The sibling's key: the session refuses the entry rather than giving two rows one identity.
      fieldOf(log, key).setValue('row_0');
    });
    expect(fieldOf(log, key).errors.map((error) => error.kind)).toContain('row-key');

    act(() => {
      expect(handleOf(log).setValue('f_row_key', 'row_1', 'row_1').outcome).toBe('committed');
    });

    // The record took this write, so the entry the session refused is answered and the control
    // must not keep announcing it beside the value that replaced it.
    expect(fieldOf(log, key).errors).toEqual([]);
  });
});
