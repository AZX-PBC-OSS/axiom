// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ValueState, WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField, useWatch } from '@azx-pbc/axiom-react';
import { HOOKS_ACCESS, HOOKS_SCHEMA, HOOKS_VALUES } from './hooks-fixture.js';

afterEach(cleanup);

interface Log {
  readonly watches: Map<string, number>;
  readonly values: Map<string, ValueState>;
  readonly writes: Map<string, (value: WireValue) => void>;
}

function createLog(): Log {
  return { watches: new Map(), values: new Map(), writes: new Map() };
}

function count(log: Log, key: string): void {
  log.watches.set(key, (log.watches.get(key) ?? 0) + 1);
}

function WatchReader({
  fieldId,
  log,
}: {
  readonly fieldId: string;
  readonly log: Log;
}): ReactElement {
  const value = useWatch(fieldId);
  count(log, fieldId);
  log.values.set(fieldId, value);
  return <span data-testid={`watch-${fieldId}`} />;
}

function WriteReader({
  fieldId,
  log,
}: {
  readonly fieldId: string;
  readonly log: Log;
}): ReactElement {
  const field = useField(fieldId);
  log.writes.set(fieldId, field.setValue);
  return <span data-testid={`field-${fieldId}`} />;
}

function Harness({ log }: { readonly log: Log }): ReactElement {
  return (
    <FormProvider compiled={HOOKS_SCHEMA} initialValues={HOOKS_VALUES} access={HOOKS_ACCESS}>
      <WatchReader fieldId="f_name" log={log} />
      <WatchReader fieldId="f_secret" log={log} />
      <WatchReader fieldId="f_masked" log={log} />
      <WatchReader fieldId="f_hidden" log={log} />
      <WriteReader fieldId="f_amount" log={log} />
      <WriteReader fieldId="f_note" log={log} />
    </FormProvider>
  );
}

function write(log: Log, fieldId: string, value: WireValue): void {
  const setValue = log.writes.get(fieldId);
  if (setValue === undefined) throw new Error(`${fieldId} never rendered`);
  setValue(value);
}

function valueOf(log: Log, fieldId: string): ValueState {
  const value = log.values.get(fieldId);
  if (value === undefined) throw new Error(`${fieldId} was never watched`);
  return value;
}

describe('useWatch', () => {
  it('re-renders for its own value and not for an unrelated edit', () => {
    const log = createLog();
    render(<Harness log={log} />);
    const before = log.watches.get('f_name') ?? 0;

    act(() => {
      write(log, 'f_note', 'unrelated');
    });

    expect(log.watches.get('f_name')).toBe(before);
  });

  it('re-renders nothing for a change that only moves a message', () => {
    const log = createLog();
    render(<Harness log={log} />);
    const before = log.watches.get('f_name') ?? 0;
    expect(valueOf(log, 'f_name')).toEqual({ kind: 'value', value: 'Ada' });

    // `f_amount` feeds a `warn` rule on `f_name`: the message appears, the value does not move.
    act(() => {
      write(log, 'f_amount', '0');
    });

    expect(log.watches.get('f_name')).toBe(before);
    expect(valueOf(log, 'f_name')).toEqual({ kind: 'value', value: 'Ada' });
  });

  it('reports a withheld value without spelling it', () => {
    const log = createLog();
    render(<Harness log={log} />);

    expect(valueOf(log, 'f_secret')).toEqual({ kind: 'withheld', reason: 'write_only' });
    expect(valueOf(log, 'f_masked')).toEqual({ kind: 'withheld', reason: 'masked' });
    expect(valueOf(log, 'f_hidden')).toEqual({ kind: 'withheld', reason: 'hidden' });
    const seen = JSON.stringify([
      valueOf(log, 'f_secret'),
      valueOf(log, 'f_masked'),
      valueOf(log, 'f_hidden'),
    ]);
    expect(seen).not.toContain('SENTINEL-WRITE-ONLY');
    expect(seen).not.toContain('SENTINEL-MASKED');
    expect(seen).not.toContain('EXCLUDED-SENTINEL');
  });
});
