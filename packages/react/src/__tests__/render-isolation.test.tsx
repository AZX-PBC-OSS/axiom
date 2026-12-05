// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { StrictMode } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { WireValue } from '@azx-pbc/axiom-runtime';
import { FormProvider, useField, useFormState } from '@azx-pbc/axiom-react';
import type { PublishTrace, ShowErrorsPolicy } from '@azx-pbc/axiom-react';
import { BAD_ROW, HOOKS_ACCESS, HOOKS_SCHEMA, HOOKS_VALUES, initialRows } from './hooks-fixture.js';

afterEach(cleanup);

const ROWS = initialRows().map((row) => String(row['f_row_key']));

interface CaptureLog {
  readonly renders: Map<string, number>;
  readonly traces: PublishTrace[];
  readonly writes: Map<string, (value: WireValue) => void>;
  readonly blurs: Map<string, () => void>;
}

function createLog(): CaptureLog {
  return { renders: new Map(), traces: [], writes: new Map(), blurs: new Map() };
}

function rendersOf(log: CaptureLog, key: string): number {
  return log.renders.get(key) ?? 0;
}

function count(log: CaptureLog, key: string): void {
  log.renders.set(key, rendersOf(log, key) + 1);
}

function RowReader({
  rowKey,
  log,
}: {
  readonly rowKey: string;
  readonly log: CaptureLog;
}): ReactElement {
  const field = useField('f_row_value', rowKey);
  count(log, rowKey);
  log.writes.set(rowKey, field.setValue);
  log.blurs.set(rowKey, field.onBlur);
  return (
    <span data-testid={`row-${rowKey}`}>{typeof field.value === 'string' ? field.value : ''}</span>
  );
}

function FormReader({ log }: { readonly log: CaptureLog }): ReactElement {
  const summary = useFormState();
  count(log, '$form');
  return (
    <span data-testid="summary">
      {summary.isDirty ? 'dirty' : 'clean'}:{summary.dirtyFields.join(',')}
    </span>
  );
}

interface HarnessProps {
  readonly log: CaptureLog;
  readonly strict: boolean;
  readonly display?: ShowErrorsPolicy;
  readonly tick?: number;
}

function Harness({ log, strict, display, tick = 0 }: HarnessProps): ReactElement {
  const tree = (
    <>
      <FormProvider
        compiled={HOOKS_SCHEMA}
        initialValues={HOOKS_VALUES}
        access={HOOKS_ACCESS}
        {...(display === undefined ? {} : { showErrors: display })}
        onPublish={(trace) => log.traces.push(trace)}
      >
        {ROWS.map((rowKey) => (
          <RowReader key={rowKey} rowKey={rowKey} log={log} />
        ))}
        <FormReader log={log} />
      </FormProvider>
      <span data-testid="tick">{tick}</span>
    </>
  );
  return strict ? <StrictMode>{tree}</StrictMode> : tree;
}

function write(log: CaptureLog, rowKey: string, value: WireValue): void {
  const setValue = log.writes.get(rowKey);
  if (setValue === undefined) throw new Error(`${rowKey} never rendered`);
  setValue(value);
}

function blur(log: CaptureLog, rowKey: string): void {
  const onBlur = log.blurs.get(rowKey);
  if (onBlur === undefined) throw new Error(`${rowKey} never rendered`);
  onBlur();
}

function lastTrace(log: CaptureLog): PublishTrace {
  const trace = log.traces.at(-1);
  if (trace === undefined) throw new Error('nothing was published');
  return trace;
}

describe.each([false, true])('row isolation (strict=%s)', (strict) => {
  it('re-renders the edited row, no sibling, and reports one rule evaluation', () => {
    const log = createLog();
    render(<Harness log={log} strict={strict} />);
    // The assertion cannot pass by rendering nothing: every reader rendered at mount.
    expect(rendersOf(log, BAD_ROW)).toBeGreaterThan(0);
    const before = new Map(ROWS.map((rowKey) => [rowKey, rendersOf(log, rowKey)]));

    act(() => {
      write(log, BAD_ROW, 'value-edited');
    });

    expect(rendersOf(log, BAD_ROW) - (before.get(BAD_ROW) ?? 0)).toBeGreaterThan(0);
    for (const rowKey of ROWS) {
      if (rowKey === BAD_ROW) continue;
      expect(rendersOf(log, rowKey), rowKey).toBe(before.get(rowKey));
    }
    // The exported trace names exactly the edited binding, and the pass evaluated one rule.
    expect(lastTrace(log).bindings).toEqual([`f_row_value@string:${BAD_ROW}`]);
    expect(lastTrace(log).ruleEvaluations).toEqual({ r_row_value: 1 });
  });

  it('adds no render and no evaluation when one row blurs', () => {
    const log = createLog();
    render(<Harness log={log} strict={strict} />);
    const before = new Map(ROWS.map((rowKey) => [rowKey, rendersOf(log, rowKey)]));
    act(() => {
      blur(log, BAD_ROW);
    });

    // The blurred row states the new fact; every sibling's props are the objects they already
    // had, so no sibling renders at all (StrictMode doubles the row's own renders, not theirs).
    expect(rendersOf(log, BAD_ROW)).toBeGreaterThan(before.get(BAD_ROW) ?? 0);
    for (const rowKey of ROWS) {
      if (rowKey === BAD_ROW) continue;
      expect(rendersOf(log, rowKey), rowKey).toBe(before.get(rowKey));
    }
    // A blur changes no evaluated fact, so no pass ran and the trace reports none.
    expect(lastTrace(log).ruleEvaluations).toEqual({});
    expect(lastTrace(log).bindings).toEqual([`f_row_value@string:${BAD_ROW}`]);
  });
});

describe('one edit in a production render', () => {
  it('renders the edited row exactly once', () => {
    const log = createLog();
    render(<Harness log={log} strict={false} />);
    const before = rendersOf(log, BAD_ROW);

    act(() => {
      write(log, BAD_ROW, 'value-once');
    });

    expect(rendersOf(log, BAD_ROW) - before).toBe(1);
  });
});

describe('the form channel', () => {
  it('renders once for the first keystroke and not at all for the second', () => {
    const log = createLog();
    render(<Harness log={log} strict={false} />);
    const baseline = rendersOf(log, '$form');
    expect(baseline).toBeGreaterThan(0);

    act(() => {
      write(log, BAD_ROW, 'first');
    });
    expect(rendersOf(log, '$form') - baseline).toBe(1);

    const afterFirst = rendersOf(log, '$form');
    act(() => {
      write(log, BAD_ROW, 'second');
    });
    // The summary already said dirty with this binding named: nothing it reports changed.
    expect(rendersOf(log, '$form')).toBe(afterFirst);
  });

  it('names the dirty binding in the summary it reports', () => {
    const log = createLog();
    render(<Harness log={log} strict={false} />);
    act(() => {
      write(log, BAD_ROW, 'summary');
    });
    // An edit to one row moves the row's value, its member's value and the container's value,
    // so every binding whose delivered value changed is named.
    expect(document.querySelector('[data-testid="summary"]')?.textContent).toBe(
      `dirty:f_rows,f_rows@string:${BAD_ROW},f_row_value@string:${BAD_ROW}`,
    );
  });

  it('re-renders for an unrelated prop change, proving the reader is not inert', () => {
    const log = createLog();
    const view = render(<Harness log={log} strict={false} tick={0} />);
    const before = rendersOf(log, '$form');

    view.rerender(<Harness log={log} strict={false} tick={1} />);

    expect(rendersOf(log, '$form') - before).toBe(1);
    expect(document.querySelector('[data-testid="tick"]')?.textContent).toBe('1');
  });
});
