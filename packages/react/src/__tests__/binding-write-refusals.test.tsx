// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { WriteRefusedError } from '@azx-pbc/axiom-runtime';
import type { AccessEntry } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField, useForm, useFormState } from '@azx-pbc/axiom-react';
import type { FieldProps } from '@azx-pbc/axiom-react';
import { ACCESS, INITIAL_VALUES, SCHEMA } from './form-fixture.js';

afterEach(cleanup);

/**
 * A write is judged by the state the control rendered, so these tests read both answers and
 * assert they agree: the props a binding publishes, and the refusal the session returns for the
 * same reference. A control that paints one answer while the guard gives another is the defect
 * class this file exists to catch, and the assertion compares the two rather than trusting
 * either one alone.
 */

/** `ACCESS` with the named fields overridden, so one test reads only the access it is about. */
function accessWith(...entries: readonly AccessEntry[]): readonly AccessEntry[] {
  const byField = new Map(ACCESS.map((entry) => [entry.fieldId, entry]));
  for (const entry of entries) byField.set(entry.fieldId, entry);
  return [...byField.values()];
}

/** The fixture's array, whose member is the only row-scoped value these tests write. */
const ROW_ACCESS = accessWith(
  { fieldId: 'f_row_key', access: 'read_only' },
  { fieldId: 'f_row_value', access: 'read_write' },
);

interface CaptureLog {
  readonly fields: Map<string, FieldProps>;
  readonly dirtyFields: Map<string, readonly string[]>;
  readonly handles: Map<string, ReturnType<typeof useForm>>;
  readonly outcomes: Map<string, unknown>;
}

function createLog(): CaptureLog {
  return {
    fields: new Map(),
    dirtyFields: new Map(),
    handles: new Map(),
    outcomes: new Map(),
  };
}

interface Binding {
  readonly fieldId: string;
  readonly rowKey?: string | number;
}

function bindingKeyOf(binding: Binding): string {
  return binding.rowKey === undefined
    ? binding.fieldId
    : `${binding.fieldId}@${typeof binding.rowKey}:${String(binding.rowKey)}`;
}

/**
 * One control bound to a binding, rendering the attributes the binding's own answers name.
 *
 * `disabled` and `readOnly` are separate on purpose: a `read_only` value stays focusable and
 * copyable, so a control must paint `readOnly` there rather than `disabled`.
 */
function FieldReader({
  binding,
  log,
}: {
  readonly binding: Binding;
  readonly log: CaptureLog;
}): ReactElement {
  const field = useField(binding.fieldId, binding.rowKey);
  useLayoutEffect(() => {
    log.fields.set(field.bindingKey, field);
  });
  return (
    <input
      data-testid={field.bindingKey}
      disabled={field.disabled}
      readOnly={field.readOnly}
      value={field.text}
      onChange={() => undefined}
    />
  );
}

function SummaryReader({ log }: { readonly log: CaptureLog }): null {
  const summary = useFormState();
  useLayoutEffect(() => {
    log.dirtyFields.set('form', summary.dirtyFields);
  });
  return null;
}

function HandleReader({ log }: { readonly log: CaptureLog }): null {
  const handle = useForm();
  useLayoutEffect(() => {
    log.handles.set('form', handle);
  });
  return null;
}

interface HarnessProps {
  readonly access: readonly AccessEntry[];
  readonly bindings: readonly Binding[];
  readonly log: CaptureLog;
  readonly children?: ReactNode;
}

function Harness({ access, bindings, log, children }: HarnessProps): ReactElement {
  return (
    <FormProvider compiled={SCHEMA} initialValues={INITIAL_VALUES} access={access}>
      <SummaryReader log={log} />
      <HandleReader log={log} />
      {bindings.map((binding) => (
        <FieldReader key={bindingKeyOf(binding)} binding={binding} log={log} />
      ))}
      {children}
    </FormProvider>
  );
}

function fieldOf(log: CaptureLog, key: string): FieldProps {
  const field = log.fields.get(key);
  if (field === undefined) throw new Error(`${key} never committed`);
  return field;
}

function handleOf(log: CaptureLog): ReturnType<typeof useForm> {
  const handle = log.handles.get('form');
  if (handle === undefined) throw new Error('the handle never committed');
  return handle;
}

function dirtyFieldsOf(log: CaptureLog): readonly string[] {
  const dirty = log.dirtyFields.get('form');
  if (dirty === undefined) throw new Error('the summary never committed');
  return dirty;
}

/** The refusal `action` threw, so a test can name the structured code. */
function refusedBy(action: () => void): WriteRefusedError {
  try {
    action();
  } catch (error) {
    if (error instanceof WriteRefusedError) return error;
    throw error;
  }
  throw new Error('the session accepted a write it should have refused');
}

function control(testId: string): HTMLInputElement {
  const element = screen.getByTestId(testId);
  if (!(element instanceof HTMLInputElement)) throw new Error(`${testId} is not an input`);
  return element;
}

describe('a read_only binding', () => {
  it('refuses ACCESS_DENIED through the control and the handle, and keeps the session value', () => {
    const log = createLog();
    render(
      <Harness
        access={accessWith({ fieldId: 'f_b', access: 'read_only' })}
        bindings={[{ fieldId: 'f_b' }]}
        log={log}
      />,
    );

    const readOnly = fieldOf(log, 'f_b');
    expect(readOnly.access).toBe('read_only');
    // A read_only value is announced with `readOnly`, never `disabled`: it stays focusable and
    // copyable, which a disabled input is not.
    expect(readOnly.readOnly).toBe(true);
    expect(readOnly.a11y.readOnly).toBe(true);
    expect(readOnly.disabled).toBe(false);
    expect(readOnly.a11y.disabled).toBe(false);
    expect(readOnly.mayWrite).toBe(false);
    expect(control('f_b').readOnly).toBe(true);
    expect(control('f_b').disabled).toBe(false);
    expect(control('f_b').value).toBe('3');

    const refusal = refusedBy(() => {
      readOnly.setValue('9');
    });
    expect(refusal.code).toBe('ACCESS_DENIED');
    expect(refusal.fieldId).toBe('f_b');

    // The same reference written programmatically is judged by the same guard, and the handle
    // reports that refusal as a tagged outcome instead of throwing.
    const outcome = handleOf(log).setValue('f_b', '9');
    expect(outcome).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_b',
      origin: 'user',
    });

    expect(fieldOf(log, 'f_b').value).toBe('3');
    expect(fieldOf(log, 'f_b').text).toBe('3');
    expect(control('f_b').value).toBe('3');
  });
});

describe('a binding disabled by an enabled rule', () => {
  it('paints the control disabled and refuses the same write with DISABLED', () => {
    const log = createLog();
    render(
      <Harness access={ACCESS} bindings={[{ fieldId: 'f_b' }, { fieldId: 'f_flag' }]} log={log} />,
    );

    // `f_flag` is enabled while `f_b < 10`; raising `f_b` shuts the control off.
    act(() => {
      fieldOf(log, 'f_b').setValue('20');
    });

    const disabled = fieldOf(log, 'f_flag');
    expect(disabled.enabled).toBe(false);
    expect(disabled.disabled).toBe(true);
    expect(disabled.a11y.disabled).toBe(true);
    expect(disabled.readOnly).toBe(false);
    expect(disabled.mayWrite).toBe(false);
    expect(control('f_flag').disabled).toBe(true);

    const refusal = refusedBy(() => {
      disabled.setValue(true);
    });
    expect(refusal.code).toBe('DISABLED');
    expect(refusal.fieldId).toBe('f_flag');

    // A programmatic write to the same reference gets the same code, so the rendered disabled
    // state and the guard are one answer rather than two.
    const outcome = handleOf(log).setValue('f_flag', true);
    expect(outcome).toMatchObject({ outcome: 'refused', code: 'DISABLED', fieldId: 'f_flag' });

    expect(fieldOf(log, 'f_flag').value).toBeUndefined();
    expect(control('f_flag').value).toBe('');

    // Widening the rule again re-opens the control and must not surface the refused value.
    act(() => {
      fieldOf(log, 'f_b').setValue('3');
    });
    expect(fieldOf(log, 'f_flag').enabled).toBe(true);
    expect(fieldOf(log, 'f_flag').disabled).toBe(false);
    expect(control('f_flag').disabled).toBe(false);
    expect(fieldOf(log, 'f_flag').value).toBeUndefined();
  });
});

describe('a systemComputed field', () => {
  it('refuses a user write and still publishes the writer’s value', () => {
    const log = createLog();
    // `f_total` is writer-owned by the `r_total` compute rule. Granting read_write access is
    // what makes the refusal the ownership guard's rather than the access answer's.
    render(
      <Harness
        access={accessWith({ fieldId: 'f_total', access: 'read_write' })}
        bindings={[{ fieldId: 'f_total' }]}
        log={log}
      />,
    );

    const computed = fieldOf(log, 'f_total');
    expect(computed.access).toBe('read_write');
    expect(computed.enabled).toBe(true);
    expect(computed.disabled).toBe(false);
    expect(computed.readOnly).toBe(false);
    // Neither `enabled` nor `disabled` is the write answer: a writer owns the value, so only
    // `mayWrite` says an affordance must be static here.
    expect(computed.mayWrite).toBe(false);
    expect(computed.computation).toEqual({ kind: 'value', value: '5' });
    expect(computed.text).toBe('5');
    expect(control('f_total').value).toBe('5');

    const refusal = refusedBy(() => {
      computed.setValue('3');
    });
    expect(refusal.code).toBe('ACCESS_DENIED');
    expect(refusal.fieldId).toBe('f_total');

    const outcome = handleOf(log).setValue('f_total', '3');
    expect(outcome).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_total',
    });

    // The refused user write did not displace the computed value the control displays.
    expect(fieldOf(log, 'f_total').computation).toEqual({ kind: 'value', value: '5' });
    expect(fieldOf(log, 'f_total').text).toBe('5');
    expect(control('f_total').value).toBe('5');
  });
});

describe('a row-scoped write', () => {
  it('refuses an unaddressed row, distinguishes an unknown key, and commits a valid key', () => {
    const log = createLog();
    const row: Binding = { fieldId: 'f_row_value', rowKey: 'row_1' };
    render(<Harness access={ROW_ACCESS} bindings={[row]} log={log} />);

    expect(control('f_row_value@string:row_1').value).toBe('row-value');

    // No row named at all: the value exists once per row, so the reference is unaddressable
    // before any origin or access rule is asked.
    const unaddressed = handleOf(log).setValue('f_row_value', 'typed');
    expect(unaddressed).toMatchObject({
      outcome: 'refused',
      code: 'ROW_UNADDRESSABLE',
      fieldId: 'f_row_value',
    });

    // A key that names no row is a different refusal: the reference *is* row-scoped, but the
    // array's identity does not hold it. Reporting this as unaddressable would suggest the row
    // exists under another name.
    const unknown = handleOf(log).setValue('f_row_value', 'typed', 'row_9');
    expect(unknown).toMatchObject({
      outcome: 'refused',
      code: 'ROW_KEY_NOT_FOUND',
      fieldId: 'f_rows',
      rowKey: 'row_9',
    });

    expect(control('f_row_value@string:row_1').value).toBe('row-value');

    // The valid key commits through the session handle …
    act(() => {
      expect(handleOf(log).setValue('f_row_value', 'by-handle', 'row_1').outcome).toBe('committed');
    });
    expect(fieldOf(log, 'f_row_value@string:row_1').value).toBe('by-handle');

    // … and through the bound control, which addresses the same row.
    act(() => {
      fieldOf(log, 'f_row_value@string:row_1').setValue('by-control');
    });
    expect(control('f_row_value@string:row_1').value).toBe('by-control');
  });
});

describe('a value the wire refuses', () => {
  it('refuses with INVALID_VALUE and leaves the displayed value unchanged', () => {
    const log = createLog();
    render(<Harness access={ACCESS} bindings={[{ fieldId: 'f_a' }]} log={log} />);

    const before = fieldOf(log, 'f_a');
    expect(before.text).toBe('2');
    expect(control('f_a').value).toBe('2');

    // A decimal field is a wire string; a number is outside its declaration.
    const refusal = refusedBy(() => {
      before.setValue(4);
    });
    expect(refusal.code).toBe('INVALID_VALUE');
    expect(refusal.fieldId).toBe('f_a');

    // The handle answers the same value with the same code, so the two entry points do not
    // disagree about why the write failed.
    const outcome = handleOf(log).setValue('f_a', 4);
    expect(outcome).toMatchObject({ outcome: 'refused', code: 'INVALID_VALUE', fieldId: 'f_a' });

    expect(fieldOf(log, 'f_a').value).toBe('2');
    expect(fieldOf(log, 'f_a').text).toBe('2');
    expect(control('f_a').value).toBe('2');
  });
});

describe('a refusal', () => {
  it('does not mutate the draft or its dirty set', () => {
    const log = createLog();
    render(
      <Harness
        access={accessWith({ fieldId: 'f_b', access: 'read_only' })}
        bindings={[{ fieldId: 'f_a' }, { fieldId: 'f_b' }]}
        log={log}
      />,
    );

    // One accepted write moves the draft, so "unchanged" is measured against a dirty session
    // rather than a pristine one where any array would trivially compare equal.
    act(() => {
      fieldOf(log, 'f_a').setValue('4');
    });
    expect(fieldOf(log, 'f_a').value).toBe('4');
    const dirtyBefore = [...dirtyFieldsOf(log)];
    expect(dirtyBefore).toContain('f_a');

    refusedBy(() => {
      fieldOf(log, 'f_a').setValue(4);
    });
    refusedBy(() => {
      fieldOf(log, 'f_b').setValue('9');
    });

    expect(fieldOf(log, 'f_a').value).toBe('4');
    expect(fieldOf(log, 'f_a').text).toBe('4');
    expect(control('f_a').value).toBe('4');
    expect(fieldOf(log, 'f_b').value).toBe('3');
    expect(dirtyFieldsOf(log)).toEqual(dirtyBefore);
  });
});

/** A component that attempts a write while rendering, which is the path a hook must survive. */
function RenderPathWrite({
  fieldId,
  value,
  log,
}: {
  readonly fieldId: string;
  readonly value: string;
  readonly log: CaptureLog;
}): ReactElement {
  const handle = useForm();
  // The handle is the documented tagged-outcome entry point; `field.setValue` throws by
  // contract. Assigning the outcome is the test's observation of a render that did not unwind.
  log.outcomes.set('render', handle.setValue(fieldId, value));
  return <span data-testid="render-path">rendered</span>;
}

describe('a refused write on a component’s render path', () => {
  it('surfaces a tagged refusal instead of throwing out of the render', () => {
    const log = createLog();
    render(
      <Harness
        access={accessWith({ fieldId: 'f_b', access: 'read_only' })}
        bindings={[{ fieldId: 'f_b' }]}
        log={log}
      >
        <RenderPathWrite fieldId="f_b" value="9" log={log} />
      </Harness>,
    );

    expect(screen.getByTestId('render-path').textContent).toBe('rendered');
    const outcome: unknown = log.outcomes.get('render');
    expect(outcome).not.toBeInstanceOf(Error);
    expect(outcome).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_b',
      origin: 'user',
    });
    // The render's attempted write changed nothing the control shows.
    expect(fieldOf(log, 'f_b').value).toBe('3');
    expect(control('f_b').value).toBe('3');
  });
});

/** The non-throwing writers the store always publishes, named or a thrown test failure. */
function attemptersOf(field: FieldProps): {
  readonly trySetValue: NonNullable<FieldProps['trySetValue']>;
  readonly trySetNull: NonNullable<FieldProps['trySetNull']>;
  readonly tryRemoveValue: NonNullable<FieldProps['tryRemoveValue']>;
} {
  const { trySetValue, trySetNull, tryRemoveValue } = field;
  if (trySetValue === undefined || trySetNull === undefined || tryRemoveValue === undefined) {
    throw new Error('the store always publishes the non-throwing writers');
  }
  return { trySetValue, trySetNull, tryRemoveValue };
}

describe('a non-throwing write', () => {
  it('returns the refusal for an expected refusal and commits a valid write', () => {
    const log = createLog();
    render(
      <Harness
        access={accessWith({ fieldId: 'f_b', access: 'read_only' })}
        bindings={[{ fieldId: 'f_a' }, { fieldId: 'f_b' }]}
        log={log}
      />,
    );

    // The control answers with the same code the throwing door raises, without throwing.
    const refused = attemptersOf(fieldOf(log, 'f_b')).trySetValue('9');
    expect(refused).toMatchObject({
      outcome: 'refused',
      code: 'ACCESS_DENIED',
      fieldId: 'f_b',
    });
    expect(fieldOf(log, 'f_b').value).toBe('3');

    // A valid write commits and publishes, like the throwing door.
    act(() => {
      expect(attemptersOf(fieldOf(log, 'f_a')).trySetValue('9').outcome).toBe('committed');
    });
    expect(fieldOf(log, 'f_a').value).toBe('9');
    expect(control('f_a').value).toBe('9');

    // The null and remove siblings follow the same contract.
    act(() => {
      expect(attemptersOf(fieldOf(log, 'f_a')).trySetNull().outcome).toBe('committed');
    });
    expect(fieldOf(log, 'f_a').text).toBe('');
    act(() => {
      expect(attemptersOf(fieldOf(log, 'f_a')).tryRemoveValue().outcome).toBe('committed');
    });
    expect(fieldOf(log, 'f_a').value).toBeUndefined();
  });

  it('returns INVALID_VALUE for a value outside the declaration', () => {
    const log = createLog();
    render(<Harness access={ACCESS} bindings={[{ fieldId: 'f_a' }]} log={log} />);

    // A decimal field is a wire string; a number is outside its declaration.
    const outcome = attemptersOf(fieldOf(log, 'f_a')).trySetValue(4);
    expect(outcome).toMatchObject({
      outcome: 'refused',
      code: 'INVALID_VALUE',
      fieldId: 'f_a',
    });
    expect(fieldOf(log, 'f_a').value).toBe('2');
  });

  it('keeps the callbacks stable across a commit to the binding', () => {
    const log = createLog();
    render(<Harness access={ACCESS} bindings={[{ fieldId: 'f_a' }]} log={log} />);

    const before = fieldOf(log, 'f_a');
    act(() => {
      attemptersOf(before).trySetValue('9');
    });
    const after = fieldOf(log, 'f_a');
    expect(after).not.toBe(before);
    expect(after.trySetValue).toBe(before.trySetValue);
    expect(after.trySetNull).toBe(before.trySetNull);
    expect(after.tryRemoveValue).toBe(before.tryRemoveValue);
    expect(after.value).toBe('9');
  });
});
