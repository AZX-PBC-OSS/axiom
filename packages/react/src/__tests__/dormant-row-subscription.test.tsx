// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccessEntry, CompiledSchema, WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField, useFieldArray } from '@azx-pbc/axiom-react';
import type { FieldArray } from '@azx-pbc/axiom-react';
import { FormStore } from '../form-store.js';

afterEach(cleanup);

/**
 * A row control that outlives its row: the list clears, the same row key comes back, and the
 * control that stayed mounted has to learn both that its binding returned and what it now holds.
 *
 * `useField`'s subscribe callback is stable for one binding, so React registers it once per
 * mount. A store that releases the registration when the row becomes unaddressable is never
 * told to re-register it, and `useSyncExternalStore` has no way to learn that it was dropped.
 */

const SCHEMA: CompiledSchema = {
  schemaId: 'react_dormant_row_subscription',
  schemaVersion: 1,
  exprVersion: 1,
  fields: [
    {
      fieldId: 'f_rows',
      primitive: 'array',
      rowKey: { mode: 'natural', fieldId: 'f_row_key' },
      fields: [
        { fieldId: 'f_row_key', primitive: 'string', control: 'text' },
        { fieldId: 'f_row_value', primitive: 'string', control: 'text' },
      ],
    },
  ],
  rules: [],
};

const ACCESS: readonly AccessEntry[] = [
  { fieldId: 'f_rows', access: 'read_write' },
  { fieldId: 'f_row_key', access: 'read_write' },
  { fieldId: 'f_row_value', access: 'read_write' },
];

const VALUES: Readonly<Record<string, WireValue>> = {
  f_rows: [{ f_row_key: 'r0', f_row_value: 'row-value' }],
};

/** One row, with the key the store binds it under. */
const ROW = { f_row_key: 'r0', f_row_value: 'row-value' } as const;

const TYPED = 'typed';

interface SubscriptionRecorder {
  readonly writes: Map<string, (value: WireValue) => void>;
  readonly arrays: Map<string, FieldArray>;
}

function createRecorder(): SubscriptionRecorder {
  return { writes: new Map(), arrays: new Map() };
}

function RowReader({ recorder }: { readonly recorder: SubscriptionRecorder }): ReactElement {
  const field = useField('f_row_value', 'r0');
  recorder.writes.set('row', field.setValue);
  return (
    <input
      data-testid="row"
      readOnly={true}
      value={typeof field.value === 'string' ? field.value : ''}
    />
  );
}

function ListReader({ recorder }: { readonly recorder: SubscriptionRecorder }): ReactElement {
  recorder.arrays.set('rows', useFieldArray('f_rows'));
  return <span data-testid="list" />;
}

function Harness({ recorder }: { readonly recorder: SubscriptionRecorder }): ReactElement {
  return (
    <FormProvider compiled={SCHEMA} initialValues={VALUES} access={ACCESS}>
      <ListReader recorder={recorder} />
      <RowReader recorder={recorder} />
    </FormProvider>
  );
}

function rowInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('[data-testid="row"]');
  if (input === null) throw new Error('the row control never rendered');
  return input;
}

describe('a row subscription whose row leaves and returns', () => {
  it('shows the value written after the row came back under the same key', () => {
    const recorder = createRecorder();
    render(<Harness recorder={recorder} />);
    expect(rowInput().value).toBe('row-value');

    // The list is cleared and the same key comes back before anything renders: the control
    // stays mounted through the whole cycle, so its registration is the one the store holds.
    act(() => {
      const list = recorder.arrays.get('rows');
      if (list === undefined) throw new Error('the list never rendered');
      list.remove('r0');
      list.append({ ...ROW });
    });

    act(() => {
      const write = recorder.writes.get('row');
      if (write === undefined) throw new Error('the row never rendered');
      write(TYPED);
    });

    expect(rowInput().value).toBe(TYPED);
  });

  it('keeps the registration and notifies it once its row is addressable again', () => {
    const store = new FormStore(
      { compiled: SCHEMA, initialValues: VALUES, access: ACCESS },
      'test',
    );
    const listener = vi.fn();
    store.subscribe('f_row_value', 'r0', listener);

    expect(store.getFieldProps('f_row_value', 'r0').value).toBe('row-value');
    expect(store.subscriptionCount('f_row_value', 'r0')).toBe(1);

    // The row is unaddressable: the registration goes dormant rather than being released.
    store.setValueFor('f_rows')([]);
    expect(store.subscriptionCount('f_row_value', 'r0')).toBe(1);
    expect(listener).not.toHaveBeenCalled();

    // The same key is written back: the dormant registration is told its binding returned.
    store.setValueFor('f_rows')([{ ...ROW }]);
    expect(store.subscriptionCount('f_row_value', 'r0')).toBe(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getFieldProps('f_row_value', 'r0').value).toBe('row-value');

    store.setValueFor('f_row_value', 'r0')(TYPED);
    expect(store.subscriptionCount('f_row_value', 'r0')).toBe(1);
    expect(store.getFieldProps('f_row_value', 'r0').value).toBe(TYPED);
  });

  it('reads a dormant row without minting it a new identity', () => {
    const store = new FormStore(
      { compiled: SCHEMA, initialValues: VALUES, access: ACCESS },
      'test',
    );
    store.subscribe('f_row_value', 'r0', () => undefined);
    expect(store.getFieldProps('f_row_value', 'r0').value).toBe('row-value');

    store.setValueFor('f_rows')([]);
    expect(store.retainedBindings().rowRefs).toBe(0);

    expect(store.getFieldProps('f_row_value', 'r0').value).toBeUndefined();
    expect(store.retainedBindings().rowRefs).toBe(0);
  });
});

describe('a control left mounted on a removed row', () => {
  it('keeps the form mounted and states an empty value instead of throwing', () => {
    const recorder = createRecorder();

    function Host(): ReactElement {
      const [pokes, setPokes] = useState(0);
      return (
        <FormProvider compiled={SCHEMA} initialValues={VALUES} access={ACCESS}>
          <button
            type="button"
            data-testid="poke"
            onClick={() => setPokes((count) => count + 1)}
          >{`poke ${String(pokes)}`}</button>
          <ListReader recorder={recorder} />
          <RowReader recorder={recorder} />
        </FormProvider>
      );
    }

    render(<Host />);
    expect(rowInput().value).toBe('row-value');

    // The row leaves in one commit; the control stays mounted, because it is bound to a key
    // rather than rendered from the list.
    act(() => {
      const list = recorder.arrays.get('rows');
      if (list === undefined) throw new Error('the list never rendered');
      list.remove('r0');
    });

    // Any host re-render reaches the dormant control. It must answer "no value", not throw a
    // refusal that takes the whole provider's subtree down with it.
    act(() => {
      fireEvent.click(screen.getByTestId('poke'));
    });

    expect(screen.getByTestId('poke')).toBeDefined();
    expect(rowInput().value).toBe('');
  });
});
