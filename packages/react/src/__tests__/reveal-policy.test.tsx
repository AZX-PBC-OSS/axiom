// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { WireRecord, WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, getInputHints, useField, useForm, useFormState } from '@azx-pbc/axiom-react';
import type { FieldProps, FormHandle, FormSummary, ShowErrorsPolicy } from '@azx-pbc/axiom-react';
import { BAD_ROW, HOOKS_ACCESS, HOOKS_SCHEMA, HOOKS_VALUES, initialRows } from './hooks-fixture.js';

afterEach(cleanup);

const POLICIES: readonly ShowErrorsPolicy[] = ['touched', 'always', 'submit'];

/** The initial record with one row the item rule rejects, so a failure exists from the start. */
function valuesWithFailure(): Readonly<Record<string, WireValue>> {
  const rows: WireRecord[] = initialRows().map((row) =>
    row['f_row_key'] === BAD_ROW ? { ...row, f_row_value: 'bad' } : row,
  );
  return { ...HOOKS_VALUES, f_rows: rows };
}

interface Log {
  readonly fields: Map<string, FieldProps>;
  readonly renders: Map<string, number>;
  readonly summaries: Map<string, FormSummary>;
  readonly handles: Map<string, FormHandle>;
}

function createLog(): Log {
  return { fields: new Map(), renders: new Map(), summaries: new Map(), handles: new Map() };
}

function summaryOf(log: Log): FormSummary | undefined {
  return log.summaries.get('current');
}

function handleOf(log: Log): FormHandle | undefined {
  return log.handles.get('current');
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
  const key = rowKey === undefined ? fieldId : `${fieldId}@${rowKey}`;
  log.fields.set(key, field);
  log.renders.set(key, (log.renders.get(key) ?? 0) + 1);
  return <span data-testid={key} />;
}

function SummaryReader({ log }: { readonly log: Log }): ReactElement {
  log.summaries.set('current', useFormState());
  return <span data-testid="summary" />;
}

function HandleReader({ log }: { readonly log: Log }): ReactElement {
  log.handles.set('current', useForm());
  return <span data-testid="handle" />;
}

interface HarnessProps {
  readonly log: Log;
  readonly policy: ShowErrorsPolicy;
  readonly fields: readonly { readonly fieldId: string; readonly rowKey?: string }[];
  readonly values?: Readonly<Record<string, WireValue>>;
}

function Harness({ log, policy, fields, values }: HarnessProps): ReactElement {
  return (
    <FormProvider
      compiled={HOOKS_SCHEMA}
      initialValues={values ?? HOOKS_VALUES}
      access={HOOKS_ACCESS}
      showErrors={policy}
    >
      <HandleReader log={log} />
      <SummaryReader log={log} />
      {fields.map(({ fieldId, rowKey }) => (
        <FieldReader
          key={`${fieldId}@${String(rowKey)}`}
          fieldId={fieldId}
          {...(rowKey === undefined ? {} : { rowKey })}
          log={log}
        />
      ))}
    </FormProvider>
  );
}

function fieldOf(log: Log, key: string): FieldProps {
  const field = log.fields.get(key);
  if (field === undefined) throw new Error(`${key} never rendered`);
  return field;
}

const FAILING_ROW = { fieldId: 'f_row_value', rowKey: BAD_ROW } as const;

describe.each(POLICIES)('reveal policy %s', (policy) => {
  it('agrees with the accessibility state and reveals per the policy', () => {
    const log = createLog();
    render(
      <Harness log={log} policy={policy} fields={[FAILING_ROW]} values={valuesWithFailure()} />,
    );
    const field = fieldOf(log, `f_row_value@${BAD_ROW}`);

    expect(field.invalid).toBe(true);
    expect(field.a11y.invalid).toBe(field.showError);
    // Nothing has been interacted with. `always` paints on the first pass; the other two wait
    // for a visit, which is the whole difference between them.
    expect(field.showError).toBe(policy === 'always');
  });

  it("reveals the failure once the policy's trigger is met", () => {
    const log = createLog();
    render(
      <Harness log={log} policy={policy} fields={[FAILING_ROW]} values={valuesWithFailure()} />,
    );

    act(() => {
      if (policy === 'submit') {
        // A submission attempt is the trigger `submit` waits for. It is invalid, so it settles.
        void handleOf(log)?.handleSubmit(() => undefined);
      } else if (policy === 'touched') {
        // Leaving the control is a visit, and `touched` reveals on it. A write is a visit too,
        // but this failure is about the value already held, so the blur is the sharper trigger:
        // it proves the reveal does not depend on the value moving.
        fieldOf(log, `f_row_value@${BAD_ROW}`).onBlur();
      }
    });

    const field = fieldOf(log, `f_row_value@${BAD_ROW}`);
    expect(field.a11y.invalid).toBe(field.showError);
    expect(field.showError).toBe(true);
  });
});

describe('the binding ergonomics', () => {
  it('hands one function for both setValue and onChange', () => {
    const log = createLog();
    render(<Harness log={log} policy="submit" fields={[{ fieldId: 'f_name' }]} />);
    const field = fieldOf(log, 'f_name');
    expect(field.onChange).toBe(field.setValue);
  });

  it('keeps onBlur identical across an unrelated write, and records a blur as touched', () => {
    const log = createLog();
    render(
      <Harness
        log={log}
        policy="touched"
        fields={[{ fieldId: 'f_name' }, { fieldId: 'f_note' }]}
      />,
    );
    const before = fieldOf(log, 'f_name').onBlur;

    act(() => {
      fieldOf(log, 'f_note').setValue('an unrelated write');
    });
    expect(fieldOf(log, 'f_name').onBlur).toBe(before);
    expect(fieldOf(log, 'f_name').touched).toBe(false);

    act(() => {
      before();
    });
    expect(fieldOf(log, 'f_name').touched).toBe(true);
  });

  it('publishes the declaration, the opening value and whether the value moved', () => {
    const log = createLog();
    render(<Harness log={log} policy="submit" fields={[{ fieldId: 'f_note' }]} />);
    const field = fieldOf(log, 'f_note');
    expect(field.descriptor.fieldId).toBe('f_note');
    expect(field.descriptor.control).toBe('textarea');
    expect(field.initialValue).toBeUndefined();
    expect(field.dirty).toBe(false);

    act(() => {
      field.setValue('typed');
    });

    expect(fieldOf(log, 'f_note').dirty).toBe(true);
    expect(fieldOf(log, 'f_note').initialValue).toBeUndefined();
  });

  it('carries the module-cached hint table for its declared control', () => {
    const log = createLog();
    render(<Harness log={log} policy="submit" fields={[{ fieldId: 'f_note' }]} />);

    expect(fieldOf(log, 'f_note').hints).toBe(getInputHints('textarea'));
  });

  it('writes the authored empty value and removes the value on request', () => {
    const log = createLog();
    render(<Harness log={log} policy="submit" fields={[{ fieldId: 'f_note' }]} />);

    act(() => {
      fieldOf(log, 'f_note').setValue('typed');
    });
    expect(fieldOf(log, 'f_note').value).toBe('typed');

    act(() => {
      fieldOf(log, 'f_note').setNull();
    });
    expect(fieldOf(log, 'f_note').value).toBeNull();

    act(() => {
      fieldOf(log, 'f_note').removeValue();
    });
    expect(fieldOf(log, 'f_note').value).toBeUndefined();
  });

  it('announces read_only with readOnly, and disables only a failed enabled rule', () => {
    const log = createLog();
    render(
      <Harness
        log={log}
        policy="submit"
        fields={[{ fieldId: 'f_name' }, { fieldId: 'f_total' }, { fieldId: 'f_masked' }]}
      />,
    );

    const name = fieldOf(log, 'f_name');
    expect(name.disabled).toBe(!name.enabled);
    expect(name.readOnly).toBe(false);

    // A read-only field is announced by `readOnly`, not `disabled`: disabling it would take it out
    // of the tab order and make the value uncopyable. A masked field is withheld without being
    // read-only.
    const total = fieldOf(log, 'f_total');
    expect(total.readOnly).toBe(true);
    expect(total.disabled).toBe(false);
    expect(total.a11y.readOnly).toBe(true);
    expect(total.a11y.disabled).toBe(false);
    expect(fieldOf(log, 'f_masked').readOnly).toBe(false);
  });

  it('does not mark a read_only or hidden binding touched', () => {
    const log = createLog();
    render(
      <Harness
        log={log}
        policy="touched"
        fields={[{ fieldId: 'f_total' }, { fieldId: 'f_hidden' }]}
      />,
    );
    const totalRenders = log.renders.get('f_total') ?? 0;
    const hiddenRenders = log.renders.get('f_hidden') ?? 0;

    act(() => {
      fieldOf(log, 'f_total').onBlur();
      fieldOf(log, 'f_hidden').onBlur();
    });

    expect(log.renders.get('f_total')).toBe(totalRenders);
    expect(log.renders.get('f_hidden')).toBe(hiddenRenders);
    expect(summaryOf(log)?.touchedFields).toEqual([]);
  });
});
