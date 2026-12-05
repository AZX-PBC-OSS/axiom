// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import type { ReactElement } from 'react';
import { AxiomError, WriteRefusedError } from '@azx-pbc/axiom-runtime';
import type { CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FormProvider, useField } from '@azx-pbc/axiom-react';
import type { FieldProps } from '@azx-pbc/axiom-react';
import { ACCESS, INITIAL_VALUES, SCHEMA } from './form-fixture.js';

// `vitest.config.ts` does not enable `globals`, so Testing Library's automatic cleanup is
// not registered and each test releases its tree itself.
afterEach(cleanup);

/** What the field readers saw, kept outside React: renders, last snapshot and write callbacks. */
interface RenderLog {
  readonly renders: Map<string, number>;
  readonly snapshots: Map<string, FieldProps>;
  readonly writes: Map<string, (value: WireValue) => void>;
}

function createLog(): RenderLog {
  return { renders: new Map(), snapshots: new Map(), writes: new Map() };
}

function rendersOf(log: RenderLog, fieldId: string): number {
  return log.renders.get(fieldId) ?? 0;
}

function snapshotOf(log: RenderLog, fieldId: string): FieldProps {
  const props = log.snapshots.get(fieldId);
  if (props === undefined) throw new Error(`${fieldId} never rendered`);
  return props;
}

/** Writes through the callback the control was handed, as a user action would. */
function write(log: RenderLog, fieldId: string, value: WireValue): void {
  const setValue = log.writes.get(fieldId);
  if (setValue === undefined) throw new Error(`${fieldId} never rendered`);
  setValue(value);
}

function FieldReader({
  fieldId,
  log,
}: {
  readonly fieldId: string;
  readonly log: RenderLog;
}): ReactElement {
  const field = useField(fieldId);
  log.renders.set(fieldId, rendersOf(log, fieldId) + 1);
  log.snapshots.set(fieldId, field);
  log.writes.set(fieldId, field.setValue);
  return (
    <span data-testid={fieldId} data-visible={String(field.visible)}>
      {JSON.stringify(field.value ?? null)}
    </span>
  );
}

interface HarnessProps {
  readonly log: RenderLog;
  readonly strict: boolean;
  readonly tick: number;
}

/** One provider with a control per declared field, plus a knob that re-renders the tree. */
function Harness({ log, strict, tick }: HarnessProps): ReactElement {
  const tree = (
    <>
      <FormProvider compiled={SCHEMA} initialValues={INITIAL_VALUES} access={ACCESS}>
        {SCHEMA.fields.map((field) => (
          <FieldReader key={field.fieldId} fieldId={field.fieldId} log={log} />
        ))}
      </FormProvider>
      <span data-testid="tick">{tick}</span>
    </>
  );
  return strict ? <StrictMode>{tree}</StrictMode> : tree;
}

describe('render isolation', () => {
  it('gives a sibling field no extra render when another field is written', () => {
    const log = createLog();
    render(<Harness log={log} strict={false} tick={0} />);
    const beforeA = rendersOf(log, 'f_a');
    const beforeB = rendersOf(log, 'f_b');

    act(() => {
      write(log, 'f_a', '6');
    });

    expect(rendersOf(log, 'f_a') - beforeA).toBe(1);
    expect(rendersOf(log, 'f_b') - beforeB).toBe(0);
    expect(screen.getByTestId('f_a').textContent).toBe('"6"');
  });

  it('gives a sibling field no extra render under React 19 StrictMode, and no warning', () => {
    const errorSpy = vi.spyOn(console, 'error');
    const warnSpy = vi.spyOn(console, 'warn');
    const log = createLog();
    render(<Harness log={log} strict tick={0} />);
    const baselineA = rendersOf(log, 'f_a');
    const baselineB = rendersOf(log, 'f_b');
    const sibling = snapshotOf(log, 'f_b');

    act(() => {
      write(log, 'f_a', '6');
    });

    expect(rendersOf(log, 'f_a')).toBeGreaterThan(baselineA);
    // StrictMode renders a component twice, so the baseline is the comparison: what a
    // sibling must not receive is any render of its own on top of it.
    expect(rendersOf(log, 'f_b')).toBe(baselineB);
    expect(snapshotOf(log, 'f_b')).toBe(sibling);
    expect(errorSpy.mock.calls).toEqual([]);
    expect(warnSpy.mock.calls).toEqual([]);
  });
});

describe('snapshot identity', () => {
  it('returns the same FieldProps object across a render that changed nothing', () => {
    const log = createLog();
    const view = render(<Harness log={log} strict={false} tick={0} />);
    const beforeA = snapshotOf(log, 'f_a');
    const beforeB = snapshotOf(log, 'f_b');

    view.rerender(<Harness log={log} strict={false} tick={1} />);

    expect(screen.getByTestId('tick').textContent).toBe('1');
    expect(snapshotOf(log, 'f_a')).toBe(beforeA);
    expect(snapshotOf(log, 'f_b')).toBe(beforeB);
    expect(snapshotOf(log, 'f_a').setValue).toBe(beforeA.setValue);
  });

  it('keeps the sibling snapshot identical after a write and a re-render', () => {
    const log = createLog();
    const view = render(<Harness log={log} strict={false} tick={0} />);
    const beforeA = snapshotOf(log, 'f_a');
    const sibling = snapshotOf(log, 'f_b');

    act(() => {
      write(log, 'f_a', '6');
    });
    view.rerender(<Harness log={log} strict={false} tick={1} />);

    expect(snapshotOf(log, 'f_a')).not.toBe(beforeA);
    expect(snapshotOf(log, 'f_b')).toBe(sibling);
  });
});

describe('field state', () => {
  it('exposes the evaluated state the report produced', () => {
    const log = createLog();
    render(<Harness log={log} strict={false} tick={0} />);

    expect(snapshotOf(log, 'f_a').value).toBe('2');
    expect(snapshotOf(log, 'f_a').messages).toEqual([]);
    expect(snapshotOf(log, 'f_total').computation).toEqual({ kind: 'value', value: '5' });
    expect(snapshotOf(log, 'f_total').enabled).toBe(false);

    const secret = snapshotOf(log, 'f_secret');
    expect(secret.access).toBe('write_only');
    expect(secret.value).toBeUndefined();

    const hidden = snapshotOf(log, 'f_hidden');
    expect(hidden.visible).toBe(false);
    expect(hidden.value).toBeUndefined();
    expect(hidden.computation).toEqual({ kind: 'withheld' });
    expect(screen.getByTestId('f_hidden').getAttribute('data-visible')).toBe('false');
  });

  it('re-renders a dependent control and reports the failing message', () => {
    const log = createLog();
    render(<Harness log={log} strict={false} tick={0} />);
    expect(snapshotOf(log, 'f_flag').visible).toBe(false);

    act(() => {
      write(log, 'f_a', '6');
    });
    expect(snapshotOf(log, 'f_flag').visible).toBe(true);
    expect(snapshotOf(log, 'f_total').computation).toEqual({ kind: 'value', value: '9' });

    act(() => {
      write(log, 'f_a', '0');
    });
    expect(snapshotOf(log, 'f_a').messages).toEqual([
      {
        ruleId: 'r_a_minimum',
        severity: 'block',
        status: 'FAIL',
        messageKey: 'validate.a_minimum',
        params: { minimum: '1' },
      },
    ]);
  });

  it('refuses a write to a field the projection makes read-only', () => {
    const log = createLog();
    render(<Harness log={log} strict={false} tick={0} />);
    const total = snapshotOf(log, 'f_total');

    let refusal: WriteRefusedError | undefined;
    try {
      write(log, 'f_total', '1');
    } catch (error) {
      if (!(error instanceof WriteRefusedError)) throw error;
      refusal = error;
    }

    expect(refusal?.code).toBe('ACCESS_DENIED');
    expect(snapshotOf(log, 'f_total')).toBe(total);
  });
});

describe('provider contract', () => {
  it('refuses to read a field outside a FormProvider', () => {
    function Orphan(): ReactElement {
      useField('f_a');
      return <span />;
    }

    expect(() => render(<Orphan />)).toThrow(/useField must be called inside a FormProvider/);
  });

  it('refuses a field the compiled artifact does not declare', () => {
    const log = createLog();

    expect(() =>
      render(
        <FormProvider compiled={SCHEMA} initialValues={INITIAL_VALUES} access={ACCESS}>
          <FieldReader fieldId="f_missing" log={log} />
        </FormProvider>,
      ),
    ).toThrow(/is not a field of schema react_binding_fixture/);
  });
});

describe('provider inputs', () => {
  it('re-evaluates a narrowed access prop and keeps the values entered so far', () => {
    const log = createLog();
    const view = render(
      <FormProvider compiled={SCHEMA} initialValues={INITIAL_VALUES} access={ACCESS}>
        <FieldReader fieldId="f_a" log={log} />
      </FormProvider>,
    );
    act(() => {
      write(log, 'f_a', '8');
    });

    view.rerender(
      <FormProvider
        compiled={SCHEMA}
        initialValues={INITIAL_VALUES}
        access={[{ fieldId: 'f_a', access: 'read_only' }]}
      >
        <FieldReader fieldId="f_a" log={log} />
      </FormProvider>,
    );

    const locked = snapshotOf(log, 'f_a');
    expect(locked.access).toBe('read_only');
    expect(locked.enabled).toBe(false);
    expect(locked.value).toBe('8');
  });

  it('withholds a value the narrowed projection hides', () => {
    const log = createLog();
    const view = render(
      <FormProvider compiled={SCHEMA} initialValues={INITIAL_VALUES} access={ACCESS}>
        <FieldReader fieldId="f_a" log={log} />
      </FormProvider>,
    );
    expect(snapshotOf(log, 'f_a').value).toBe('2');

    view.rerender(
      <FormProvider
        compiled={SCHEMA}
        initialValues={INITIAL_VALUES}
        access={[{ fieldId: 'f_a', access: 'hidden' }]}
      >
        <FieldReader fieldId="f_a" log={log} />
      </FormProvider>,
    );

    expect(snapshotOf(log, 'f_a').visible).toBe(false);
    expect(snapshotOf(log, 'f_a').value).toBeUndefined();
    expect(screen.getByTestId('f_a').textContent).toBe('null');
  });

  it('withholds an array container whose rows are restricted per row', () => {
    // a per-row entry restricts one item, and the container carries every
    // row — so the binding withholds the container even beside a field-wide entry.
    const log = createLog();
    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={INITIAL_VALUES}
        access={[...ACCESS, { fieldId: 'f_rows', rowKey: 'row_1', access: 'hidden' }]}
      >
        <FieldReader fieldId="f_rows" log={log} />
      </FormProvider>,
    );

    const rows = snapshotOf(log, 'f_rows');
    expect(rows.access).toBe('hidden');
    expect(rows.visible).toBe(false);
    expect(rows.value).toBeUndefined();
    expect(screen.getByTestId('f_rows').textContent).toBe('null');
  });

  it('refuses a different artifact instead of evaluating it against the old session', () => {
    const log = createLog();
    const other: CompiledSchema = { ...SCHEMA, schemaId: 'react_binding_fixture_v2' };
    const view = render(
      <FormProvider compiled={SCHEMA} initialValues={INITIAL_VALUES} access={ACCESS}>
        <FieldReader fieldId="f_a" log={log} />
      </FormProvider>,
    );

    expect(() =>
      view.rerender(
        <FormProvider compiled={other} initialValues={INITIAL_VALUES} access={ACCESS}>
          <FieldReader fieldId="f_a" log={log} />
        </FormProvider>,
      ),
    ).toThrow(/different compiled artifact/);
  });
});

describe('a host that builds its inputs inline', () => {
  it('re-evaluates without looping or re-rendering a sibling', () => {
    const log = createLog();
    const view = render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={INITIAL_VALUES}
        access={ACCESS.map((entry) => ({ ...entry }))}
      >
        <FieldReader fieldId="f_a" log={log} />
        <FieldReader fieldId="f_b" log={log} />
      </FormProvider>,
    );
    const beforeA = rendersOf(log, 'f_a');
    const beforeB = rendersOf(log, 'f_b');
    const sibling = snapshotOf(log, 'f_b');

    // A fresh array literal on every render is the ordinary host mistake: the store cannot
    // short-circuit on identity, so it re-evaluates — and must still hand every control the
    // props object it already has, or the re-render feeds the next one and loops.
    view.rerender(
      <FormProvider
        compiled={SCHEMA}
        initialValues={INITIAL_VALUES}
        access={ACCESS.map((entry) => ({ ...entry }))}
      >
        <FieldReader fieldId="f_a" log={log} />
        <FieldReader fieldId="f_b" log={log} />
      </FormProvider>,
    );

    expect(rendersOf(log, 'f_a') - beforeA).toBe(1);
    expect(rendersOf(log, 'f_b') - beforeB).toBe(1);
    expect(snapshotOf(log, 'f_b')).toBe(sibling);
    expect(screen.getByTestId('f_a').textContent).toBe('"2"');
  });
});

describe('session lifetime', () => {
  it('keeps the entered values when the provider re-renders without a new key', () => {
    const log = createLog();
    const view = render(
      <FormProvider compiled={SCHEMA} initialValues={INITIAL_VALUES} access={ACCESS}>
        <FieldReader fieldId="f_a" log={log} />
      </FormProvider>,
    );
    act(() => {
      write(log, 'f_a', '8');
    });

    view.rerender(
      <FormProvider compiled={SCHEMA} initialValues={INITIAL_VALUES} access={ACCESS}>
        <FieldReader fieldId="f_a" log={log} />
      </FormProvider>,
    );

    expect(snapshotOf(log, 'f_a').value).toBe('8');
  });

  it('does not adopt a different starting record without a new key', () => {
    const log = createLog();
    const view = render(
      <FormProvider compiled={SCHEMA} initialValues={INITIAL_VALUES} access={ACCESS}>
        <FieldReader fieldId="f_a" log={log} />
      </FormProvider>,
    );
    act(() => {
      write(log, 'f_a', '8');
    });

    view.rerender(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{ ...INITIAL_VALUES, f_a: '9' }}
        access={ACCESS}
      >
        <FieldReader fieldId="f_a" log={log} />
      </FormProvider>,
    );

    // The session owns its values once it opens, so a different starting record is not adopted
    // in place: the host keys the provider for that, or rebaselines the open session with
    // `reset(values)`. The guide states this, and it is the difference between showing the
    // record the host asked for and submitting the one it opened with.
    expect(snapshotOf(log, 'f_a').value).toBe('8');
  });

  it('starts the new session a new key asks for', () => {
    const log = createLog();
    const view = render(
      <FormProvider key="first" compiled={SCHEMA} initialValues={INITIAL_VALUES} access={ACCESS}>
        <FieldReader fieldId="f_a" log={log} />
      </FormProvider>,
    );
    act(() => {
      write(log, 'f_a', '8');
    });

    view.rerender(
      <FormProvider key="second" compiled={SCHEMA} initialValues={{ f_a: '7' }} access={ACCESS}>
        <FieldReader fieldId="f_a" log={log} />
      </FormProvider>,
    );

    expect(snapshotOf(log, 'f_a').value).toBe('7');
  });
});

describe('a row binding the declaration cannot address', () => {
  it('refuses a row key on a field that holds no rows with a named code and the field', () => {
    // `useField(fieldId, rowKey)` cannot be typed against the artifact: `fieldId` is a
    // `string` the artifact declares at run time, so the hook admits any field and any row key.
    // The provider refuses the pairing instead of returning a plausible empty value, and the
    // refusal is the runtime's own error with the field as its path — not a bare `Error`.
    function ScalarWithRow(): ReactElement {
      useField('f_a', 'r1');
      return <span />;
    }

    let refusal: unknown;
    try {
      render(
        <FormProvider compiled={SCHEMA} initialValues={INITIAL_VALUES} access={ACCESS}>
          <ScalarWithRow />
        </FormProvider>,
      );
    } catch (error) {
      refusal = error;
    }

    expect(refusal).toBeInstanceOf(AxiomError);
    if (!(refusal instanceof AxiomError)) throw new Error('expected an AxiomError refusal');
    expect(refusal.code).toBe('ENGINE_ERROR');
    expect(refusal.path).toBe('f_a');
    expect(refusal.message).toContain('holds no rows, so a row key cannot name one');
  });

  it('keeps a legal row binding working', () => {
    const log = createLog();
    function RowReader(): ReactElement {
      const field = useField('f_row_value', 'r1');
      log.snapshots.set('f_row_value', field);
      return <span>{String(field.bindingKey)}</span>;
    }
    render(
      <FormProvider
        compiled={SCHEMA}
        initialValues={{
          ...INITIAL_VALUES,
          f_rows: [{ f_row_key: 'r1', f_row_value: 'one' }],
        }}
        access={ACCESS}
      >
        <RowReader />
      </FormProvider>,
    );
    expect(snapshotOf(log, 'f_row_value').bindingKey).toBe('f_row_value@string:r1');
  });
});

describe('the withheld fact', () => {
  it('states withheld with its reason instead of an absent value', () => {
    const log = createLog();
    render(<Harness log={log} strict={false} tick={0} />);

    const secret = snapshotOf(log, 'f_secret');
    expect(secret.value).toBeUndefined();
    expect(secret.withheld).toBe(true);
    expect(secret.withheldReason).toBe('write_only');

    const hidden = snapshotOf(log, 'f_hidden');
    expect(hidden.value).toBeUndefined();
    expect(hidden.withheld).toBe(true);
    expect(hidden.withheldReason).toBe('hidden');

    const editable = snapshotOf(log, 'f_a');
    expect(editable.withheld).toBe(false);
    expect(editable.withheldReason).toBeUndefined();
  });
});

describe('the announce list', () => {
  it('is empty for a valid untouched binding', () => {
    const log = createLog();
    render(<Harness log={log} strict={false} tick={0} />);

    const field = snapshotOf(log, 'f_a');
    expect(field.showError).toBe(false);
    expect(field.announce).toEqual([]);
  });

  it('paints exactly the visible failures once the control shows a failure', () => {
    const log = createLog();
    render(<Harness log={log} strict={false} tick={0} />);

    act(() => {
      write(log, 'f_a', '0');
    });

    const field = snapshotOf(log, 'f_a');
    expect(field.showError).toBe(true);
    const announced = field.announce;
    if (announced === undefined) throw new Error('the store always publishes announce');
    expect(announced).toBe(field.visibleErrors);
    expect(announced).toHaveLength(1);
    const first = announced[0];
    if (first === undefined) throw new Error('a blocking failure must be announced');
    expect(first).toMatchObject({ kind: 'validate', ruleId: 'r_a_minimum' });
  });

  it('keeps the same announce array across a render that moves no failure', () => {
    const log = createLog();
    const view = render(<Harness log={log} strict={false} tick={0} />);
    const before = snapshotOf(log, 'f_a').announce;

    view.rerender(<Harness log={log} strict={false} tick={1} />);

    expect(snapshotOf(log, 'f_a').announce).toBe(before);
  });
});

describe('the untyped door', () => {
  it('refuses a declared field id where a row key belongs, naming the typed door', () => {
    function Swapped(): ReactElement {
      useField('f_a', 'f_b');
      return <span />;
    }

    let refusal: unknown;
    try {
      render(
        <FormProvider compiled={SCHEMA} initialValues={INITIAL_VALUES} access={ACCESS}>
          <Swapped />
        </FormProvider>,
      );
    } catch (error) {
      refusal = error;
    }

    expect(refusal).toBeInstanceOf(Error);
    if (!(refusal instanceof Error)) throw new Error('expected a refusal');
    expect(refusal.message).toContain('useField("f_a", "f_b")');
    expect(refusal.message).toContain('typed door');
  });
});
