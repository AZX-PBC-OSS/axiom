// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { FormProvider, useField, useFieldArray, useForm } from '@azx-pbc/axiom-react';
import type { FormHandle, PublishTrace } from '@azx-pbc/axiom-react';
import { ACCESS, INITIAL_VALUES, SCHEMA } from './form-fixture.js';

afterEach(cleanup);

/**
 * What unmounting a consumer actually releases.
 *
 * A leak of this kind is invisible in the DOM: React ignores a notification to an unmounted
 * component, so a mock being called proves nothing. The published trace names the bindings the
 * store notified, and the store only iterates registrations that still exist — so a binding
 * that is absent from the trace after its consumer unmounted is a registration that was
 * released, not a callback that quietly did nothing.
 */

interface HarnessLog {
  readonly traces: PublishTrace[];
  readonly handles: Map<string, FormHandle>;
}

function createLog(): HarnessLog {
  return { traces: [], handles: new Map() };
}

function HandleReader({ log }: { readonly log: HarnessLog }): null {
  log.handles.set('current', useForm());
  return null;
}

function FieldConsumer({ fieldId }: { readonly fieldId: string }): null {
  useField(fieldId);
  return null;
}

function ListConsumer(): null {
  useFieldArray('f_rows');
  return null;
}

function handleOf(log: HarnessLog): FormHandle {
  const handle = log.handles.get('current');
  if (handle === undefined) throw new Error('the handle never rendered');
  return handle;
}

function lastTrace(log: HarnessLog): PublishTrace {
  const trace = log.traces.at(-1);
  if (trace === undefined) throw new Error('nothing was published');
  return trace;
}

interface TreeProps {
  readonly log: HarnessLog;
  readonly showFields: boolean;
  readonly showList: boolean;
}

const TREE_ACCESS = [
  ...ACCESS,
  { fieldId: 'f_row_key', access: 'read_write' as const },
  { fieldId: 'f_row_value', access: 'read_write' as const },
];

function Tree({ log, showFields, showList }: TreeProps): ReactElement {
  return (
    <FormProvider
      compiled={SCHEMA}
      initialValues={INITIAL_VALUES}
      access={TREE_ACCESS}
      onPublish={(trace) => {
        log.traces.push({
          bindings: trace.bindings,
          arrays: trace.arrays,
          ruleEvaluations: trace.ruleEvaluations,
          recordChanged: trace.recordChanged,
        });
      }}
    >
      <HandleReader log={log} />
      {showFields ? <FieldConsumer fieldId="f_a" /> : null}
      {showFields ? <FieldConsumer fieldId="f_b" /> : null}
      {showList ? <ListConsumer /> : null}
    </FormProvider>
  );
}

describe('unmounting a field consumer', () => {
  it('releases its registration, so a later publish notifies no binding for it', () => {
    const log = createLog();
    const view = render(<Tree log={log} showFields showList={false} />);

    // A mounted consumer is notified, which proves the trace can name one.
    act(() => {
      handleOf(log).setValue('f_a', '6');
    });
    expect(lastTrace(log).bindings).toContain('f_a');

    view.rerender(<Tree log={log} showFields={false} showList={false} />);
    log.traces.length = 0;

    act(() => {
      handleOf(log).setValue('f_a', '7');
    });
    // The write committed, but no live registration remained to name it.
    expect(handleOf(log).getField('f_a').value).toEqual({ kind: 'value', value: '7' });
    expect(lastTrace(log).bindings).toEqual([]);
  });

  it('keeps the registration of a consumer that is still mounted', () => {
    const log = createLog();
    const view = render(<Tree log={log} showFields showList={false} />);
    // Unmount `f_a` only; `f_b` stays.
    view.rerender(
      <FormProvider
        compiled={SCHEMA}
        initialValues={INITIAL_VALUES}
        access={ACCESS}
        onPublish={(trace) => {
          log.traces.push({
            bindings: trace.bindings,
            arrays: trace.arrays,
            ruleEvaluations: trace.ruleEvaluations,
            recordChanged: trace.recordChanged,
          });
        }}
      >
        <HandleReader log={log} />
        <FieldConsumer fieldId="f_b" />
      </FormProvider>,
    );
    log.traces.length = 0;

    act(() => {
      handleOf(log).setValue('f_a', '8');
    });
    expect(lastTrace(log).bindings).toEqual([]);

    act(() => {
      handleOf(log).setValue('f_b', '9');
    });
    expect(lastTrace(log).bindings).toEqual(['f_b']);
  });
});

describe('unmounting an array consumer', () => {
  it('releases its structure registration, so a later append notifies no array', () => {
    const log = createLog();
    const view = render(<Tree log={log} showFields={false} showList />);

    act(() => {
      handleOf(log).batch([
        {
          kind: 'append',
          fieldId: 'f_rows',
          value: { f_row_key: 'row_2', f_row_value: 'appended' },
          origin: 'user',
        },
      ]);
    });
    expect(lastTrace(log).arrays).toEqual(['f_rows']);

    view.rerender(<Tree log={log} showFields={false} showList={false} />);
    log.traces.length = 0;

    act(() => {
      handleOf(log).batch([
        {
          kind: 'append',
          fieldId: 'f_rows',
          value: { f_row_key: 'row_3', f_row_value: 'appended-again' },
          origin: 'user',
        },
      ]);
    });
    // The append committed through the engine; no list registration remained to notify.
    expect(handleOf(log).getField('f_rows').value).toBeDefined();
    expect(lastTrace(log).arrays).toEqual([]);
  });
});
